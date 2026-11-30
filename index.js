// Expo Router expects native screens. enableScreens(false) left Fabric layout
// callbacks firing while the Android surface stayed black (tabs mounted, no paint).
// Opaque-index overlay is handled in app/_layout + app/index instead.
require('expo-router/entry');
