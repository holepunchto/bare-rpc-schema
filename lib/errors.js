module.exports = class SchemaError extends Error {
  constructor(msg, code, fn = SchemaError) {
    super(`${code}: ${msg}`)
    this.code = code

    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, fn)
    }
  }

  get name() {
    return 'SchemaError'
  }

  static INVALID_ROLES(msg) {
    return new SchemaError(msg, 'INVALID_ROLES', SchemaError.INVALID_ROLES)
  }

  static INVALID_NAME(msg) {
    return new SchemaError(msg, 'INVALID_NAME', SchemaError.INVALID_NAME)
  }

  static DUPLICATE_NAME(msg) {
    return new SchemaError(msg, 'DUPLICATE_NAME', SchemaError.DUPLICATE_NAME)
  }

  static UNKNOWN_ROLE(msg) {
    return new SchemaError(msg, 'UNKNOWN_ROLE', SchemaError.UNKNOWN_ROLE)
  }

  static INVALID_TYPE(msg) {
    return new SchemaError(msg, 'INVALID_TYPE', SchemaError.INVALID_TYPE)
  }

  static UNKNOWN_TYPE(msg) {
    return new SchemaError(msg, 'UNKNOWN_TYPE', SchemaError.UNKNOWN_TYPE)
  }

  static RESERVED_NAME(msg) {
    return new SchemaError(msg, 'RESERVED_NAME', SchemaError.RESERVED_NAME)
  }

  static RECURSIVE_TYPE(msg) {
    return new SchemaError(msg, 'RECURSIVE_TYPE', SchemaError.RECURSIVE_TYPE)
  }
}
