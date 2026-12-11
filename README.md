# bare-rpc-schema

Typed schema declarations for <https://github.com/holepunchto/bare-rpc> code generation. A schema declares the types and commands of a session between two roles, and resolves to a plain description that code generators for each language read.

```
npm i bare-rpc-schema
```

Both sides of a session are always generated from the same schema. A schema therefore has no versions, and anything about it can change between generations, including names, order and types.

## Usage

```js
const Schema = require('bare-rpc-schema')

const schema = new Schema({ roles: ['host', 'bundle'] })

schema.struct('point', [
  { name: 'x', type: 'int' },
  { name: 'y', type: 'int' },
  { name: 'label', type: { optional: 'string' } }
])

schema.enum('status', ['idle', 'busy'])

schema.request('move', { server: 'bundle', request: 'point', response: 'status' })
schema.request('watch', { server: 'bundle', request: 'point', response: { stream: 'status' } })
schema.event('log', { server: 'host', data: 'string' })

const json = schema.toJSON()
```

`new Schema({ roles })` takes the names of the two roles of a session. Each command is served by one of them, and the other is its client. Which side of a session plays which role is up to the generated code and its callers.

`schema.struct(name, fields)` declares a struct, whose fields are `{ name, type }` objects. A struct has at least one field. `schema.enum(name, values)` declares an enum with its values, which are strings.

`schema.variant(name, { tag, branches })` declares a variant, which holds the fields of one of its `branches`, `{ value, fields }`. Its values are objects with the fields of their branch, and a `tag` field holding the `value` of the branch, which is a string. A branch may have no fields, and no field may be named after the tag:

```js
schema.variant('shape', {
  tag: 'kind',
  branches: [
    { value: 'circle', fields: [{ name: 'radius', type: 'float64' }] },
    { value: 'square', fields: [{ name: 'side', type: 'float64' }] }
  ]
})
```

`schema.request(name, { server, request, response })` declares a request, which the `server` role answers. `request` is the data sent with it and `response` the data of the reply. Either is a type, or `{ stream: type }` for a stream of values of the type. Omit either to send no data.

`schema.event(name, { server, data })` declares an event, which the `server` role receives and does not answer. `data` is a type, or omitted to send no data. Events cannot stream.

`schema.union(name, types)` declares a union, which holds a value of one of `types`. The types must hold different kinds of values, so that a value tells which type it is of: booleans, numbers, strings, buffers, arrays, or objects, which are structs, variants and records. A union cannot hold an optional type or `json`, as their values can be of any kind, but it can itself be optional:

```js
schema.union('id', ['uint', 'string'])
```

Types, commands and roles are named in kebab-case, such as `send-message`, where each word starts with a letter. Types and commands may also be named within namespaces, separated by `/`, such as `blobs/put`, which is how `schema.use()` names them. Fields, and the tags of variants, are named as the keys of the objects that hold them, such as `displayName` or `created_at`, with letters, digits and `_`. Code generators convert the names to the style of their language, and keep the keys of fields where their language has objects with keys, such as in JavaScript. Types and commands are named apart, so a type and a command may share a name. Types may be used before they are declared.

`schema.toJSON()` checks that every type is known and resolves the schema. Declaring something invalid throws a `SchemaError` with one of these codes, either right away or, for types not yet known, from `toJSON()`:

- `INVALID_ROLES`: There are not exactly two roles, or they share a name.
- `INVALID_NAME`: A name of a type, command or role is not kebab-case, or one of its words starts with a digit. Or the name of a field or tag has other characters than letters, digits and `_`, or the value of an enum or branch is not a string, or is empty.
- `DUPLICATE_NAME`: A name is already taken, or a type is named after a primitive.
- `UNKNOWN_ROLE`: A command is served by a role the schema does not have.
- `INVALID_TYPE`: A type is malformed, a struct has no fields, two types of a union hold the same kind of value, an optional type is nested directly in another, or the chunks of a stream are optional.
- `UNKNOWN_TYPE`: A type is not a primitive and is not declared.
- `RECURSIVE_TYPE`: Every value of a struct, variant or union contains itself, directly or through other types, so none of its values could ever end. A struct may contain itself through an array or optional, which can be empty, and a variant through some of its branches, as long as another branch does not.
- `RESERVED_NAME`: A name is reserved in the language of a code generator, such as a command named `then` in JavaScript. Code generators throw this, and `DUPLICATE_NAME` for names that only clash in their language.

## Namespaces

`schema.use(namespace, declare)` declares the types and commands of a module within `namespace`, so that modules can be composed into one schema without their names clashing. It calls `declare` with a view of the schema that names everything declared through it within the namespace, such as `blobs/put` for `put`. A module refers to its own types by their plain names, which are also within the namespace, and cannot refer to the types of the schema that uses it. `schema.roles` gives the names of the roles, so that a module can declare its commands without knowing them:

```js
// blobs.js
module.exports = function blobs(schema) {
  const [host, bundle] = schema.roles

  schema.struct('blob', [{ name: 'data', type: 'buffer' }])
  schema.request('put', { server: bundle, request: 'blob', response: 'string' })
  schema.event('changed', { server: host, data: 'string' })
}
```

```js
schema.use('blobs', require('./blobs'))
```

A module may use other modules, which are named within its own namespace, such as `blobs/index/get`. The same module may be used under several namespaces. Code generators turn each namespace into an object, or the equivalent in their language, with the methods and handlers of its commands, so no command may have the name of a namespace next to it. Types keep their place in the flat set of types, and their namespaces become words of their names, such as `BlobsBlob` for `blobs/blob`.

## Types

A type is one of these:

- The name of a primitive, struct, enum, variant or union, such as `'uint'` or `'point'`.
- `{ array: type }`: A list of values of the type.
- `{ record: type }`: An object with string keys and values of the type.
- `{ optional: type }`: A value of the type, or none. It cannot directly contain another optional type, since most languages cannot tell the two apart.

The primitives are:

| Type      | Value                                 |
| --------- | ------------------------------------- |
| `bool`    | A boolean.                            |
| `uint`    | An unsigned integer of up to 64 bits. |
| `uint8`   | An unsigned 8-bit integer.            |
| `uint16`  | An unsigned 16-bit integer.           |
| `uint32`  | An unsigned 32-bit integer.           |
| `uint64`  | An unsigned 64-bit integer.           |
| `int`     | A signed integer of up to 64 bits.    |
| `int8`    | A signed 8-bit integer.               |
| `int16`   | A signed 16-bit integer.              |
| `int32`   | A signed 32-bit integer.              |
| `int64`   | A signed 64-bit integer.              |
| `float32` | A 32-bit floating point number.       |
| `float64` | A 64-bit floating point number.       |
| `string`  | A string of Unicode text.             |
| `buffer`  | A sequence of bytes.                  |
| `json`    | Any JSON value.                       |

## Encoding

Values are encoded with <https://github.com/holepunchto/compact-encoding>, as follows. Every code generator must encode them exactly like this, so that the generated sides of a session agree.

| Type               | Encoding                                                                                                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bool`             | One byte, `0` or `1`, as `c.bool`.                                                                                                                                        |
| `uint`             | A compact unsigned integer, as `c.uint`.                                                                                                                                  |
| `uint8` - `uint64` | The integer in little-endian order, in 1, 2, 4 or 8 bytes, as `c.uint8` through `c.uint64`.                                                                               |
| `int`              | The ZigZag encoding of the integer as a `uint`, as `c.int`.                                                                                                               |
| `int8` - `int64`   | The ZigZag encoding of the integer in little-endian order, as `c.int8` through `c.int64`.                                                                                 |
| `float32`          | The IEEE 754 binary32 value in little-endian order, as `c.float32`.                                                                                                       |
| `float64`          | The IEEE 754 binary64 value in little-endian order, as `c.float64`.                                                                                                       |
| `string`           | The byte length of its UTF-8 encoding as a `uint`, then that encoding, as `c.string`.                                                                                     |
| `buffer`           | The byte length as a `uint`, then the bytes, as `c.buffer`.                                                                                                               |
| `json`             | The JSON text of the value as a `string`, as `c.json`.                                                                                                                    |
| `{ array: t }`     | The number of values as a `uint`, then each value as `t`.                                                                                                                 |
| `{ record: t }`    | The number of entries as a `uint`, then for each entry its key as a `string` and its value as `t`, as `c.record(c.string, t)`. The order of the entries is not defined.   |
| `{ optional: t }`  | One byte, `0` for none, or `1` followed by the value as `t`. Any other byte is invalid.                                                                                   |
| struct             | Each field as its type, in the order declared, with nothing between them.                                                                                                 |
| enum               | The position of the value among the values declared, from `0`, as a `uint`. A position past the last value is invalid.                                                    |
| variant            | The position of the branch among the branches declared, from `0`, as a `uint`, then each field of the branch as for a struct. A position past the last branch is invalid. |
| union              | The position of the type of the value among the types declared, from `0`, as a `uint`, then the value as that type. A position past the last type is invalid.             |

A request, reply or event without data sends no bytes. A streamed request or reply sends each value of the stream as a chunk of its own. Since a struct has at least one field, every value encodes to at least one byte, so no chunk is empty.

Commands are numbered from `0` in the order of their names, compared by UTF-16 code unit. Since every name is kebab-case ASCII, that is the order of their bytes.

## JSON Schema

`schema.fromJSONSchema(name, json)` declares the types of a JSON Schema, such as one exported from Zod with `z.toJSONSchema()`, and returns the type to use in a command:

```js
const request = schema.fromJSONSchema(
  'create-user-request',
  z.toJSONSchema(createUserRequest, { io: 'input' })
)
const response = schema.fromJSONSchema(
  'create-user-response',
  z.toJSONSchema(createUserResponse, { io: 'output' })
)

schema.request('create-user', { server: 'bundle', request, response })
```

The root of the schema is declared as `name`. Other objects, variants and enums in it are declared with names made from where they are, such as `create-user-request-address` for the object in the `address` property, or from their `title`. Definitions in `$defs` are named after their key, and may refer to themselves. A shape that has already been imported into the schema, with the same encoding, is reused instead of declared again, so a type that Zod repeats in many places is declared once.

| JSON Schema                                         | Type                |
| --------------------------------------------------- | ------------------- |
| `boolean`                                           | `bool`              |
| `integer`                                           | `uint` or `int`     |
| `number`                                            | `float64`           |
| `string`                                            | `string`            |
| `enum` or `const` of strings                        | An enum             |
| `array` with `items`                                | An array            |
| `object` with `properties`                          | A struct            |
| `object` with `additionalProperties` only           | A record            |
| `object` with both, or any value, `{}`              | `json`              |
| A union, `anyOf` or `oneOf`, or several `type`s     | A union             |
| A union with `null`, or a `type` with `'null'`      | An optional         |
| `$ref` to `#`, `#/$defs/...` or `#/definitions/...` | The referenced type |

An `integer` is a `uint` if its `minimum` is at least `0`, or its `exclusiveMinimum` at least `-1`, and an `int` otherwise.

A property of a struct that is not `required`, or may be `null`, is optional. A property that is never valid, as with `not: {}`, is left out.

A record holds values of the type of `additionalProperties`. An object with both `properties` and `additionalProperties`, as from `z.looseObject()`, becomes `json` instead, so that every key is kept.

A union has a type for each kind of value, or is just that type if there is one kind:

- Strings become an enum if they are all literals, and a `string` otherwise.
- Numbers, literal or not, become the number type that holds them all.
- Booleans become a `bool`.
- Objects become a variant, tagged by a property whose `const` or `enum` of strings differs in each object. A branch with several values of the tag becomes a branch for each value, so that the value is kept.
- A union that allows any value becomes `json`.

Other keywords that only validate or describe values, such as `maximum`, `pattern`, `format` and `description`, are ignored. Zod's refinements and transforms are not part of the JSON Schema, so they still have to run where the data is used, such as in a handler.

To choose the type yourself, such as a fixed width integer or a buffer, give it as `x-bare-rpc`, such as with `.meta({ 'x-bare-rpc': 'uint32' })` in Zod.

Anything else throws a `SchemaError` with the code `INVALID_TYPE` that tells where in the JSON Schema it is. This includes unions of objects that no property tells apart, such as objects told apart by which keys they have, unions of several arrays, `allOf`, `not`, `if` and `prefixItems`.

## JavaScript

`bare-rpc-schema/javascript` generates a JavaScript module from a schema, with a class for each role:

```js
const generate = require('bare-rpc-schema/javascript')

const { source, types, dependencies } = generate(schema, { module: 'esm' })
```

`source` is the module and `types` its TypeScript declarations. `dependencies` lists the packages the module imports, `bare-rpc` and `compact-encoding`, with the versions it needs. `opts` takes `module`, either `'cjs'`, the default, or `'esm'`, and `imports`, the specifiers to import `bare-rpc` and `compact-encoding` with, such as `{ 'bare-rpc': './vendor/bare-rpc' }`.

Commands are converted to camelCase, and types and roles to PascalCase. `generate.className(role)` returns the name of the class of a role, such as `Host` for `host`, and its handlers are of the type `HostHandlers`. Structs are plain objects with the names of their fields as keys, variants are plain objects with the tag and the fields of their branch, unions are the value of their type, records are objects without a prototype, `json` values are what `JSON.parse()` returns, enums are their values, optional values are `null` when there are none, arrays are arrays, and buffers are `Uint8Array`s. Every integer type is a `number`. `compact-encoding` throws for integers it cannot hold exactly, so `uint64` and `uint` hold up to `Number.MAX_SAFE_INTEGER`, 2^53 - 1, and `int64` and `int` from -2^52 to 2^52 - 1, as their ZigZag encoding doubles them.

Each side of a session creates the class of its role with a duplex `stream`, the handlers for the commands that the role serves, and the options of `bare-rpc`:

```js
const { Host, Bundle } = require('./generated')

const bundle = new Bundle(stream, {
  async move(point, req) {
    return 'busy'
  },
  async *watch(point, req) {
    yield 'idle'
    yield 'busy'
  }
})

const host = new Host(otherStream, {
  log(line, event) {
    console.log(line)
  }
})

await host.move({ x: 1, y: 2 }) // 'busy'

for await (const status of host.watch({ x: 1, y: 2 })) console.log(status)

bundle.log('hello')
```

Each command the role sends is a method:

- A request returns a promise of its reply. A request stream takes an iterable or async iterable of values, and a response stream is returned as an async iterable. A request without data takes no data.
- An event returns nothing.
- Requests take the `signal` and `timeout` options of `bare-rpc` last. Leaving a response stream early, such as with `break`, cancels the request. An error thrown by the values of a request stream cancels the request with that error.

Each command the role serves calls the handler of the same name with its data, unless it has none, and the incoming request or event. A request stream is passed as an async iterable of values. A handler returns the reply, or a promise of it, and a response stream as an iterable or async iterable, such as from a generator. When the peer cancels the request, the response stream stops and its iterator is closed, so `finally` blocks of a generator run. `req.signal` aborts too. An error thrown by a handler rejects the request with its `message` and `code`, as with `bare-rpc`.

Each namespace is an object of the same name, with the methods of its commands, its own `handle(handlers)` and `rpc`, and an object for each namespace within it, such as `host.blobs.put(blob)`. Its handlers are an object of the same name in the handlers of the role, such as `{ name() {}, blobs: { put(blob) {} } }`.

The handlers can be given later, or replaced, with `handle(handlers)`. It replaces the handlers of the commands of its own namespace, and of each namespace within it that `handlers` has, and keeps those of the namespaces that `handlers` leaves out. A module can therefore be given `bundle.blobs` to handle its own commands without touching the others. Until a role has a handler for a request, the request is rejected with the code `UNKNOWN_COMMAND`. `rpc` is the underlying `bare-rpc` session, such as to read `idle`.

## Resolved schema

`toJSON()` returns the description that code generators read. Types and commands are sorted by name, and each command has its `id`. Every type is resolved to a reference that tells its kind:

```js
{
  roles: ['host', 'bundle'],
  types: [
    {
      kind: 'struct',
      name: 'point',
      fields: [
        { name: 'x', type: { kind: 'primitive', name: 'int' } },
        { name: 'y', type: { kind: 'primitive', name: 'int' } },
        { name: 'label', type: { kind: 'optional', type: { kind: 'primitive', name: 'string' } } }
      ]
    },
    { kind: 'enum', name: 'status', values: ['idle', 'busy'] }
  ],
  commands: [
    { id: 0, kind: 'event', name: 'log', server: 'host', client: 'bundle', data: { kind: 'primitive', name: 'string' } },
    {
      id: 1,
      kind: 'request',
      name: 'move',
      server: 'bundle',
      client: 'host',
      request: { stream: false, type: { kind: 'struct', name: 'point' } },
      response: { stream: false, type: { kind: 'enum', name: 'status' } }
    },
    // ...
  ]
}
```

A request without data has a `request` or `response` of `null`, and so does the `data` of an event without data. See `index.d.ts` for the full shape.

## License

Apache-2.0
