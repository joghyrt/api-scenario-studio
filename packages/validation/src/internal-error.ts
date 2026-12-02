export class ValidationInternalError extends Error {
  constructor(readonly phase: 'initialization' | 'structure' | 'semantics') {
    const messages = {
      initialization: 'Trusted validation schemas could not initialize.',
      structure: 'Structural validation could not complete.',
      semantics: 'Semantic validation could not complete.',
    } as const;
    super(messages[phase]);
    this.name = 'ValidationInternalError';
    delete this.stack;
  }
}
