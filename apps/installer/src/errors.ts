// An error the operator can act on: a plain message and, when useful, what to do next.
export class InstallerError extends Error {
  constructor(
    message: string,
    readonly hint?: string,
  ) {
    super(message);
    this.name = 'InstallerError';
  }
}
