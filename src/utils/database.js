const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

export const databaseHost = (uri) => {
  try {
    return new URL(uri.replace(/^mongodb(\+srv)?:/, "http:")).hostname;
  } catch {
    return "unknown";
  }
};

export const isLocalDatabase = (uri) => LOCAL_HOSTS.includes(databaseHost(uri));
