// This single-screen app receives the original URL via Linking. Keep untrusted
// payloads out of navigation paths, parameters, route history and error pages.
export function redirectSystemPath() {
  return "/";
}
