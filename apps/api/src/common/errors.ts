import { HttpException } from '@nestjs/common';

/** Application error carrying a stable machine-readable code and optional field errors. */
export class AppError extends HttpException {
  constructor(status: number, code: string, message: string, fields?: Record<string, unknown>) {
    super({ code, message, ...(fields ? { fields } : {}) }, status);
  }
}

export const Errors = {
  unauthorised(code = 'UNAUTHENTICATED', message = 'Please log in to continue.'): AppError {
    return new AppError(401, code, message);
  },
  forbidden(code = 'FORBIDDEN', message = "You don't have permission to do that."): AppError {
    return new AppError(403, code, message);
  },
  notFound(code = 'NOT_FOUND', message = 'We could not find what you asked for.'): AppError {
    return new AppError(404, code, message);
  },
  conflict(code: string, message: string): AppError {
    return new AppError(409, code, message);
  },
  badRequest(code: string, message: string, fields?: Record<string, unknown>): AppError {
    return new AppError(400, code, message, fields);
  },
  validation(message = 'Some fields are invalid.', fields?: Record<string, unknown>): AppError {
    return new AppError(400, 'VALIDATION_ERROR', message, fields);
  },
};
