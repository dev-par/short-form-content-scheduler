const runtime = globalThis as typeof globalThis & { schedulerDraftMutations?: Set<string> };

export const activeDraftMutations = (runtime.schedulerDraftMutations ??= new Set<string>());
