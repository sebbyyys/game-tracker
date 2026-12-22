/** The app icon's shortcuts (public/manifest.webmanifest) can open the app with `?do=<action>` to start something at once. */
export type LaunchAction = "log";

/** The `do` search value, or undefined when it is not one we know. */
export const launchAction = (v: unknown): LaunchAction | undefined => (v === "log" ? "log" : undefined);
