import Schema from '..'

interface GenerateOptions {
  /** The module system of the generated code. Defaults to `'cjs'`. */
  module?: 'cjs' | 'esm'
  /**
   * The specifiers the generated code imports `bare-rpc` and `compact-encoding` with, such as paths
   * to vendored copies. Each defaults to the name of the package.
   */
  imports?: { 'bare-rpc'?: string; 'compact-encoding'?: string }
}

interface Generated {
  /** The JavaScript module. */
  source: string
  /** The TypeScript declarations of the module. */
  types: string
  /** The packages the module imports, with the versions it needs. */
  dependencies: Record<string, string>
}

/**
 * Generate a JavaScript module with a class for each role of the schema.
 * @param schema - The schema to generate the module of.
 * @throws A `SchemaError` if two names of the schema are the same in JavaScript, or a name is
 * reserved there.
 */
declare function generate(schema: Schema, opts?: GenerateOptions): Generated

declare namespace generate {
  /**
   * The name of the class that the generated module declares and exports for `role`. Its handlers
   * are of the type named `<className>Handlers`.
   */
  function className(role: string): string

  export { type GenerateOptions, type Generated }
}

export = generate
