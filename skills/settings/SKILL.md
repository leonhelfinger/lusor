---
name: settings
description: Navigate the phone's own Settings app on Android and iPhone. Use when the task asks to check or change Wi-Fi, Bluetooth, notifications, battery, storage, display, sound, accessibility or an app's permissions, or to read the phone's model, OS version or software update status.
keywords: [settings, preferences, wifi, wi-fi, bluetooth, notifications, battery, storage, display, brightness, sound, accessibility, permissions, about phone, software update, os version]
platform: [android, ios]
app_package: com.android.settings
bundle_id: com.apple.Preferences
---

# Settings

## Both platforms
- Reach a known page with `phone_goto`; it names each row by the words on screen, so the route differs by platform: `phone_goto({route: ["General", "About"]})` on an iPhone, `phone_goto({route: ["About phone"]})` on Android.
- `phone_scrape` reads a page without changing anything, but it needs a screen-reading session with screenshots (`--read hybrid` or `screen`); in a tree-only session it is refused, so use `phone_goto` and read the screen it returns. When screenshots are available, `phone_scrape({url: "app://settings/general/about"})` reads the page on an iPhone.
- Row names differ by maker, OS version and build. The iPhone display page is named **Appearance** on some iOS 27 builds and **Display & Brightness** on others (including iOS 27.2.1 on a physical iPhone 16 Pro); Dark/Light appearance sits inside whichever page the screen shows. When a row is not on screen, read the screen or scroll the whole list before deciding it is missing; if `phone_goto` reports a name is not on the screen, its error lists the navigation rows that are there, so use one of those names instead of repeating the old one.
- A switch's state is the answer to "is X on". Read it from the switch, not from the row's subtitle, and confirm it again after you toggle it.
- Change only the setting the task names. Leave every other switch, slider and picker as it is.

## Android
- The main list on a stock or Pixel phone, top to bottom: Network & internet, Connected devices, Apps, Notifications, Battery, Storage, Sound & vibration, Display, Accessibility, Security & privacy, System, About phone. Samsung puts Wi-Fi and Bluetooth under Connections, and About phone near the bottom.
- The search field is at the top of the main list ("Search settings"). Type the setting's name and open the matching result. Results show the path under each title.
- Wi-Fi: Network & internet > Internet. Bluetooth: Connected devices > Connection preferences > Bluetooth. On Samsung, both are under Connections.
- One app's permissions, notifications or storage: Apps > See all apps, then the app's name.
- Android version and model: About phone. The build number and the security patch date are under Android version.
- Software updates: System > Software updates, or Software update on Samsung.
- Some pages open a confirm dialog (Forget network, Reset, Clear storage). Treat them as changes. Only confirm when the task asks for exactly that change.

## iPhone
- The main list comes in groups, top to bottom: the Apple Account card; Wi-Fi, Bluetooth, Cellular and Battery; General, Accessibility, Camera, Appearance or Display & Brightness (whichever the screen shows) and the other device pages; Notifications, Sounds & Haptics, Focus and Screen Time; Face ID & Passcode and Privacy & Security; then Apple services such as Wallet & Apple Pay.
- The display page (Appearance or Display & Brightness) holds the Dark and Light choices as rows, with a checkmark on the selected one, plus an Automatic switch. For a plain Dark or Light request, tap the Dark or Light row (the label includes the time, for example "09:41, Dark"); do not toggle Automatic, and read the checkmark back to confirm.
- On iOS 18 and later, each installed app's settings are under Apps, the last row of the main list. Older versions list the apps themselves at the bottom of the main list.
- The search field is at the top of the main list. If it is hidden, scroll the list down from the top until it shows.
- General > About shows the model, iOS version, serial number and storage totals. General > Software Update shows the update status. General > iPhone Storage lists apps by size.
- General > Transfer or Reset iPhone erases or resets the phone. Never open Reset or Erase All Content and Settings unless the task asks for that exact action, and stop to ask the person before confirming.
- Battery shows the percentage, Low Power Mode and Battery Health & Charging.
- Privacy & Security lists each permission (Location Services, Camera, Photos and others), and each one lists the apps that asked for it.

## Passcode and payment screens
- Face ID & Passcode always asks for the phone's passcode. Wallet & Apple Pay and Screen Time may ask too. Never type the passcode. While the passcode prompt is up, tap nothing except its own Cancel or close button, then report that the page needs the person's passcode.
- Never add, remove or change a payment card.

## Before reporting
Read the value from the page the task names, after any change has settled, and report it with the row label the phone shows.
