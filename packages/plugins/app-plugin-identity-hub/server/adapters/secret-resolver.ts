export interface SecretResolver {
  resolve(ref: string): Promise<string>;
}

/** Thrown when a secret ref cannot be resolved. The message never includes the secret. */
export class SecretResolveError extends Error {
  public constructor() {
    super('The secret reference could not be resolved.');
    this.name = 'SecretResolveError';
  }
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u;

/**
 * Resolves `env:VAR_NAME` or a bare env var name from the given environment.
 * Test and dev deployments use this. The plaintext value is returned to the
 * caller and is never written into an error.
 */
export function createEnvSecretResolver(
  env: Readonly<Record<string, string | undefined>> = process.env,
): SecretResolver {
  return {
    async resolve(ref: string): Promise<string> {
      const name = envVarName(ref);
      if (!name) throw new SecretResolveError();
      const value = env[name];
      if (typeof value !== 'string' || value.length === 0) {
        throw new SecretResolveError();
      }
      return value;
    },
  };
}

function envVarName(ref: string): string | undefined {
  if (typeof ref !== 'string') return undefined;
  const trimmed = ref.trim();
  const name = trimmed.startsWith('env:') ? trimmed.slice(4).trim() : trimmed;
  return ENV_NAME.test(name) ? name : undefined;
}
