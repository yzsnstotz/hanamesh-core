// DSH PluginInstallFailureKind, mirrored by api-contracts/host/install-confirmation.
const kinds = new Set([
  'pnpm-missing', 'timeout', 'not-found', 'no-matching-version', 'network',
  'disk-full', 'permission', 'build-blocked', 'integrity', 'unknown',
]);

export function installFailureKind(value) {
  return kinds.has(value) ? value : undefined;
}
