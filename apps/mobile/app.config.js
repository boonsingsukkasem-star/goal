// EAS supplies the path to its file variable only during a configured native build.
// Keep Expo's static project identity and local exports usable without Firebase.
module.exports = ({ config }) => {
  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON?.trim();
  const prod = process.env.EAS_BUILD_PROFILE === "prod";
  return {
    ...config,
    extra: {
      ...config.extra,
      // Only expose capabilities to the app. EAS file paths stay on the build machine.
      pushEnabled: {
        android: Boolean(googleServicesFile),
        ios: process.env.GOAL_IOS_PUSH_ENABLED === "true",
      },
    },
    ...(googleServicesFile && { android: { ...config.android, googleServicesFile } }),
    // expo-notifications defaults to development. Keep local simulator builds on that setting.
    plugins: config.plugins.map((entry) =>
      prod && Array.isArray(entry) && entry[0] === "expo-notifications"
        ? [entry[0], { ...entry[1], mode: "production" }]
        : entry,
    ),
  };
};
