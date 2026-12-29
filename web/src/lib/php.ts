/** PHP versions that the LiteSoup installer can install. */
export const PHP_VERSIONS = ["8.3", "8.4", "8.5"];
export const DEFAULT_PHP_VERSION = "8.4";

/** Versions to offer for a site. An older site keeps its own version in the list. */
export function phpOptions(current: string): string[] {
  return PHP_VERSIONS.includes(current) ? PHP_VERSIONS : [current, ...PHP_VERSIONS];
}
