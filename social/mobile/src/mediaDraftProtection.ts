/** iOS-specific platform protection; this is not an end-to-end cipher. */
export type DraftProtection = {
  prepareGeneration(rider: string, generation: string): Promise<void>;
  copyProtected(rider: string, generation: string, name: string, source: string, limit: number): Promise<void>;
  protectExisting(rider: string, generation: string, name: string): Promise<void>;
};

/** A stale native binary or a locked device must never fall back to an
 * unprotected copy. Preserve old drafts and report a retryable failure. */
export function requireDraftProtection(bridge: DraftProtection | null): DraftProtection {
  const safe = async (action: (native: DraftProtection) => Promise<void>) => {
    if (!bridge) throw Error('Private media protection unavailable');
    try { await action(bridge); } catch { throw Error('Private media protection unavailable'); }
  };
  return {
    prepareGeneration: (rider, generation) => safe(native => native.prepareGeneration(rider, generation)),
    copyProtected: (rider, generation, name, source, limit) => safe(native => native.copyProtected(rider, generation, name, source, limit)),
    protectExisting: (rider, generation, name) => safe(native => native.protectExisting(rider, generation, name)),
  };
}
