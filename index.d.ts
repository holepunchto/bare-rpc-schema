import SchemaError from './lib/errors'

type Primitive =
  | 'bool'
  | 'uint'
  | 'uint8'
  | 'uint16'
  | 'uint32'
  | 'uint64'
  | 'int'
  | 'int8'
  | 'int16'
  | 'int32'
  | 'int64'
  | 'float32'
  | 'float64'
  | 'string'
  | 'buffer'
  | 'json'

/**
 * A type as declared: the name of a primitive, struct, enum, variant or union, an array of a type, a
 * record with string keys and values of a type, or an optional type.
 */
type TypeExpression =
  string | { array: TypeExpression } | { record: TypeExpression } | { optional: TypeExpression }

/** The data of a request or its response: a single value of a type, or a stream of them. */
type PayloadExpression = TypeExpression | { stream: TypeExpression }

interface FieldDeclaration {
  name: string
  type: TypeExpression
}

interface BranchDeclaration {
  /** The value of the tag that selects the branch. */
  value: string
  fields?: FieldDeclaration[]
}

interface VariantOptions {
  /** The field that holds the value of the branch. */
  tag: string
  branches: BranchDeclaration[]
}

interface SchemaOptions {
  /** The two roles of a session, such as `['host', 'bundle']`. */
  roles: [string, string]
}

interface RequestOptions {
  /** The role that answers the request. */
  server: string
  /** The data sent with the request. Omit it to send none. */
  request?: PayloadExpression | null
  /** The data of the reply. Omit it to reply with none. */
  response?: PayloadExpression | null
}

interface EventOptions {
  /** The role that receives the event. */
  server: string
  /** The data sent with the event. Omit it to send none. */
  data?: TypeExpression | null
}

/** A resolved type, as found in the IR. */
type TypeReference =
  | { kind: 'primitive'; name: Primitive }
  | { kind: 'struct'; name: string }
  | { kind: 'enum'; name: string }
  | { kind: 'variant'; name: string }
  | { kind: 'union'; name: string }
  | { kind: 'array'; type: TypeReference }
  | { kind: 'record'; type: TypeReference }
  | { kind: 'optional'; type: TypeReference }

interface StructDefinition {
  kind: 'struct'
  name: string
  fields: { name: string; type: TypeReference }[]
}

interface EnumDefinition {
  kind: 'enum'
  name: string
  values: string[]
}

interface VariantDefinition {
  kind: 'variant'
  name: string
  tag: string
  branches: { value: string; fields: { name: string; type: TypeReference }[] }[]
}

interface UnionDefinition {
  kind: 'union'
  name: string
  types: TypeReference[]
}

type TypeDefinition = StructDefinition | EnumDefinition | VariantDefinition | UnionDefinition

interface Payload {
  stream: boolean
  type: TypeReference
}

interface RequestCommand {
  id: number
  kind: 'request'
  name: string
  server: string
  client: string
  request: Payload | null
  response: Payload | null
}

interface EventCommand {
  id: number
  kind: 'event'
  name: string
  server: string
  client: string
  data: TypeReference | null
}

type Command = RequestCommand | EventCommand

/** The resolved schema that emitters generate code from. */
interface SchemaJSON {
  roles: [string, string]
  /** Every struct, enum, variant and union, sorted by name. */
  types: TypeDefinition[]
  /** Every command, sorted by name, which is also the order of their ids. */
  commands: Command[]
}

interface Schema {
  /** The two roles of the session, as given to the constructor. */
  readonly roles: [string, string]

  /**
   * Declare the types and commands of a module within `namespace`, by calling `declare` with a view
   * of the schema that names everything it declares, and every type it refers to, within the
   * namespace, such as `blobs/put` for `put`.
   * @throws A `SchemaError` if `namespace` is not kebab-case, or what `declare` throws.
   */
  use(namespace: string, declare: (schema: Schema) => void): void

  /**
   * Declare a struct. Its fields are encoded in the order given.
   * @throws A `SchemaError` if the name is taken, or a field name or type is invalid.
   */
  struct(name: string, fields: FieldDeclaration[]): void

  /**
   * Declare an enum. Its values are encoded by their position in `values`.
   * @throws A `SchemaError` if the name is taken, or `values` is empty or has duplicates.
   */
  enum(name: string, values: string[]): void

  /**
   * Declare a variant, whose values are objects with the fields of one of its branches and a `tag`
   * field holding the value of that branch.
   * @throws A `SchemaError` if the name is taken, the tag or a field name is invalid, a field is
   * named after the tag, or `branches` is empty or has duplicates.
   */
  variant(name: string, opts: VariantOptions): void

  /**
   * Declare a request, which the `server` role answers.
   * @throws A `SchemaError` if the name is taken, the role is unknown, or a payload is invalid.
   */
  request(name: string, opts: RequestOptions): void

  /**
   * Declare an event, which the `server` role receives and does not answer.
   * @throws A `SchemaError` if the name is taken, the role is unknown, or the data is invalid.
   */
  event(name: string, opts: EventOptions): void

  /**
   * Resolve the schema to the form that emitters read.
   * @throws A `SchemaError` if a type is unknown, two types of a union hold the same kind of value,
   * or a struct, variant or union always contains itself, so that none of its values can end.
   */
  toJSON(): SchemaJSON

  /**
   * Declare a union, whose values are values of one of `types`. The types must hold different kinds
   * of values, such as a string and an array, so that a value tells which type it is of.
   * @throws A `SchemaError` if the name is taken, there are fewer than two types, or a type is
   * invalid.
   */
  union(name: string, types: TypeExpression[]): void

  /**
   * Declare the types of a JSON Schema, with its root named `name`.
   * @returns the type to use for the root, such as in a command.
   * @throws A `SchemaError` if `name` is taken, or the JSON Schema has something that cannot be
   * declared as a type.
   */
  fromJSONSchema(name: string, json: object): TypeExpression
}

declare class Schema {
  /**
   * @throws A `SchemaError` if there are not exactly two roles with distinct, valid names.
   */
  constructor(opts: SchemaOptions)

  static errors: typeof SchemaError
}

declare namespace Schema {
  export {
    type Primitive,
    type TypeExpression,
    type PayloadExpression,
    type FieldDeclaration,
    type BranchDeclaration,
    type VariantOptions,
    type SchemaOptions,
    type RequestOptions,
    type EventOptions,
    type TypeReference,
    type StructDefinition,
    type EnumDefinition,
    type VariantDefinition,
    type UnionDefinition,
    type TypeDefinition,
    type Payload,
    type RequestCommand,
    type EventCommand,
    type Command,
    type SchemaJSON,
    SchemaError
  }
}

export = Schema
