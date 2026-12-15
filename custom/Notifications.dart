// Notifications in the apps: Firebase Cloud Messaging, set up with the
// project's own Firebase project (its settings, in Packages) rather than a
// google-services.json, so nothing native has to be added by hand.
//
// enable asks the customer's permission, gets this phone's push token and
// registers it with the tenant API (POST /me/device-tokens), which pushes
// order updates to it. Android and iOS show them while the app is closed or
// in the background; with it open they show nothing, and the message trigger
// tells the page instead. A tap opens the app (or brings it back), and the
// opened trigger tells the page.
import 'dart:async';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';

import '../studio_runtime.dart';

class Notifications {
  static final Map<String, StudioTrigger> triggers = {
    'message': (fire, params, context) async {
      final FirebaseMessaging messaging;
      try {
        messaging = await _messaging(context);
      } catch (problem) {
        debugPrint('Duet notifications: ' + _text(problem));
        return null;
      }
      // Turned on before: registered again (a token can change, and the customer may have signed in since).
      // Once a run of the app (the trigger starts on each page its layout is drawn on).
      if (!_refreshed) {
        _refreshed = true;
        final settings = await messaging.getNotificationSettings();
        if (_allowed(settings.authorizationStatus)) unawaited(_register(context, messaging).catchError((_) => ''));
      }
      final listening = FirebaseMessaging.onMessage.listen((message) => fire(_event(message)));
      final refreshing = messaging.onTokenRefresh.listen((_) => _register(context, messaging).catchError((_) => ''));
      return () {
        listening.cancel();
        refreshing.cancel();
      };
    },
    'opened': (fire, params, context) async {
      try {
        await _messaging(context);
      } catch (problem) {
        debugPrint('Duet notifications: ' + _text(problem));
        return null;
      }
      // The tap that started the app: once, whichever page listens first.
      if (!_startHandled) {
        _startHandled = true;
        final first = await FirebaseMessaging.instance.getInitialMessage();
        if (first != null) fire(_event(first));
      }
      final listening = FirebaseMessaging.onMessageOpenedApp.listen((message) => fire(_event(message)));
      return listening.cancel;
    },
  };

  static final Map<String, StudioPackageAction> actions = {
    'enable': (params, context) async {
      final messaging = await _messaging(context);
      final settings = await messaging.requestPermission();
      if (settings.authorizationStatus == AuthorizationStatus.denied ||
          settings.authorizationStatus == AuthorizationStatus.deniedPermanently) {
        throw StateError("Notifications are turned off for this app: allow them in the phone's settings.");
      }
      if (!_allowed(settings.authorizationStatus)) throw StateError("Notifications weren't turned on.");
      await _register(context, messaging);
      return {'permission': 'granted'};
    },
    'disable': (params, context) async {
      try {
        final messaging = await _messaging(context);
        final token = await messaging.getToken();
        // Signing out must not fail on this.
        if (token != null) await context.request('DELETE', '/me/device-tokens', {'token': token}).catchError((_) => null);
        await messaging.deleteToken();
      } catch (_) {
        // Never set up, or gone already.
      }
      return <String, dynamic>{};
    },
    'status': (params, context) async {
      try {
        final messaging = await _messaging(context);
        final status = (await messaging.getNotificationSettings()).authorizationStatus;
        final permission = switch (status) {
          AuthorizationStatus.authorized || AuthorizationStatus.provisional => 'granted',
          AuthorizationStatus.denied || AuthorizationStatus.deniedPermanently => 'denied',
          AuthorizationStatus.notDetermined => 'default',
        };
        return {'permission': permission, 'enabled': permission == 'granted' && _registered};
      } catch (_) {
        return {'permission': 'unsupported', 'enabled': false};
      }
    },
  };

  static bool _startHandled = false;
  static bool _refreshed = false;
  static bool _registered = false;
  static Future<void>? _starting;

  static bool _allowed(AuthorizationStatus status) =>
      status == AuthorizationStatus.authorized || status == AuthorizationStatus.provisional;

  static String _text(Object problem) => problem is StateError ? problem.message : problem.toString();

  /// Firebase, started once with the project's settings.
  static Future<FirebaseMessaging> _messaging(StudioPackageContext context) async {
    final s = context.settings;
    final ios = defaultTargetPlatform == TargetPlatform.iOS || defaultTargetPlatform == TargetPlatform.macOS;
    final appKey = ios ? 'iosAppId' : 'androidAppId';
    final needed = {
      'apiKey': 'API key',
      'projectId': 'Project ID',
      'messagingSenderId': 'Sender ID',
      appKey: ios ? 'iOS app ID' : 'Android app ID',
    };
    final missing = [for (final entry in needed.entries) if ((s[entry.key] ?? '').trim().isEmpty) entry.value];
    if (missing.isNotEmpty) {
      throw StateError("Notifications aren't set up for the app yet: add " + missing.join(', ') + ' in Packages.');
    }
    if (Firebase.apps.isEmpty) {
      _starting ??= Firebase.initializeApp(
        options: FirebaseOptions(
          apiKey: s['apiKey']!,
          appId: s[appKey]!,
          messagingSenderId: s['messagingSenderId']!,
          projectId: s['projectId']!,
        ),
      ).then((_) {});
      await _starting;
    }
    return FirebaseMessaging.instance;
  }

  /// This phone's push token, registered with the tenant API as the customer's.
  static Future<String> _register(StudioPackageContext context, FirebaseMessaging messaging) async {
    final ios = defaultTargetPlatform == TargetPlatform.iOS;
    if (ios) {
      // iOS hands out a push token only once Apple's (APNs) is there.
      for (var tries = 0; tries < 10 && await messaging.getAPNSToken() == null; tries++) {
        await Future<void>.delayed(const Duration(milliseconds: 500));
      }
    }
    final token = await messaging.getToken();
    if (token == null || token.isEmpty) throw StateError('The phone gave no push token.');
    await context.request('POST', '/me/device-tokens', {'token': token, 'platform': ios ? 'ios' : 'android'});
    _registered = true;
    return token;
  }

  /// A message as event: its title and body, the order it's about, and all its data.
  static Map<String, dynamic> _event(RemoteMessage message) => {
        'title': message.notification?.title ?? message.data['title'] ?? '',
        'body': message.notification?.body ?? message.data['body'] ?? '',
        'orderId': message.data['order_id'] ?? '',
        'data': Map<String, dynamic>.from(message.data),
      };
}
