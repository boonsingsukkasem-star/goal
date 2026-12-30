// EAS supplies the path to its file variable only during a configured native build.
// Keep Expo's static project identity and local exports usable without Firebase.
module.exports = ({ config }) => {
  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON?.trim();
  if (!googleServicesFile) return config;
  return { ...config, android: { ...config.android, googleServicesFile } };
};
