export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export class NotFoundError extends AppError {
  constructor(message: string) {
    super(404, 'NAO_ENCONTRADO', message);
  }
}

export class ConflictError extends AppError {
  constructor(code: string, message: string) {
    super(409, code, message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Acesso negado a este recurso.') {
    super(403, 'ACESSO_NEGADO', message);
  }
}

export class ValidationError extends AppError {
  constructor(message: string) {
    super(400, 'DADOS_INVALIDOS', message);
  }
}
