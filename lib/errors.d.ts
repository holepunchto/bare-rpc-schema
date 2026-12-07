declare class SchemaError extends Error {
  readonly code: string

  static INVALID_ROLES(msg: string): SchemaError
  static INVALID_NAME(msg: string): SchemaError
  static DUPLICATE_NAME(msg: string): SchemaError
  static UNKNOWN_ROLE(msg: string): SchemaError
  static INVALID_TYPE(msg: string): SchemaError
  static UNKNOWN_TYPE(msg: string): SchemaError
  static RESERVED_NAME(msg: string): SchemaError
  static RECURSIVE_TYPE(msg: string): SchemaError
}

export = SchemaError
