export function parseSums(text: string): Map<string, string>
export function verifyReleaseSignature(input: {
  readonly sumsText: string
  readonly sums: Map<string, string>
  readonly signature: Buffer
  readonly publicKeyPem: string
}): string
export function checkArchiveEntry(entry: string): void
export function checkArchiveSafety(archive: string, format: string): void
export function classifyOperation(command: { readonly name: string; readonly grant: string; readonly effect: string }): string
export function methodsFromOperations(
  operations: readonly { readonly name: string; readonly class: string; readonly effect: string; readonly grant: string }[],
): Record<string, { class: string; accounts: string; operations: string[] }>
