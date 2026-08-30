import { stringify as stringifyYaml } from "yaml";

export type ComposeImageOverrides = Record<string, string>;

export const COMPOSE_IMAGE_LOCK_FILE = "composebastion.image-lock.yml";

export function buildComposeImageLock(overrides: ComposeImageOverrides) {
  const services = Object.fromEntries(
    Object.entries(overrides)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([service, image]) => [service, { image }])
  );
  return stringifyYaml({ services }, { lineWidth: 0 });
}
