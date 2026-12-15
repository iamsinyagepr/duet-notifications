# Notifications for Duet

Order updates on the customer's phone and in their browser, even with the app closed. The package asks for permission, registers the device with the business's tenant API (`POST /me/device-tokens`), and tells the page when a notification arrives or is tapped. The tenant API already sends a push when an order moves; this package is what receives it.

## Install

In `duet dev` or `duet code`: Packages (the puzzle piece in the bar) → Browse → Notifications → Install. Or:

```
duet add github.com/iamsinyagepr/duet-notifications
```

## Set it up

It uses the business's own Firebase project: the one the tenant API sends from (its `FIREBASE_PROJECT_ID`). In Packages → notifications → Set up, from the Firebase console's Project settings:

| Setting | Where | For |
| --- | --- | --- |
| API key, Project ID, Sender ID | General, and Cloud Messaging | everything |
| Web app ID, Web push key | Your apps → a web app; Cloud Messaging → Web Push certificates | the website |
| Android app ID | Your apps → an Android app, with the app's package name | the Android app |
| iOS app ID | Your apps → an iOS app; upload the APNs key under Cloud Messaging, and turn on Push Notifications in Xcode | the iPhone app |

They're saved in the project's `duet.json` (`packageSettings`) and built into the site and the app. Firebase's web settings are meant to be public, so nothing secret goes here.

## Use it

```duet
// In the layout every page sits in (a component with an Outlet()): listen on every page.
On(trigger: Notifications.message, do: ShowMessage(message: "${event.title}: ${event.body}"))
On(trigger: Notifications.opened, do: Navigate(to: "/orders/${event.orderId}"))

// A button: browsers ask permission only when the customer taps something.
Button(label: "Turn on order updates", onTap: Notifications.enable(
  onDone: ShowMessage(message: "You'll hear about your orders here"),
  onError: ShowMessage(message: event.error),
))

// On sign-out: unregistered first, while the session is still there.
Button(label: "Sign out", onTap: Notifications.disable(onDone: SignOut()))
```

| | |
| --- | --- |
| `Notifications.message` | A notification arrived with the page open (phones and browsers show nothing then). `event.title`, `event.body`, `event.orderId`, `event.data` |
| `Notifications.opened` | The customer tapped one, and the app or site opened from it. The same event |
| `Notifications.enable()` | Asks permission and registers this device. `onDone` gets `event.permission` |
| `Notifications.disable()` | Unregisters this device (on sign-out) |
| `Notifications.status()` | `onDone` gets `event.permission` (granted, denied, default, unsupported) and `event.enabled` |

## How it's made

- `custom/Notifications.tsx`: the website half, using Firebase's web SDK (`firebase` from npm).
- `public/duet-notifications-sw.js`: the service worker that shows notifications while the site is closed. It's served at the site's root.
- `custom/Notifications.dart`: the app half, using `firebase_core` and `firebase_messaging`. Firebase is started with the settings, so no `google-services.json` or `GoogleService-Info.plist` is needed.
