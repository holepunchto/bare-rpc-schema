const SchemaError = require('./lib/errors')
const importJSONSchema = require('./lib/json-schema')
const { primitives, kindOf } = require('./lib/kinds')

// Every word starts with a letter, so that converting a name to camelCase or snake_case keeps it
// distinct from every other name.
const word = '[a-z][a-z0-9]*(-[a-z][a-z0-9]*)*'
const identifier = new RegExp(`^${word}$`)

// Types and commands may be named within namespaces, such as `blobs/put`.
const qualified = new RegExp(`^(${word}/)*${word}$`)

// Fields are named as the keys of objects in JavaScript and JSON, so that data keeps its shape.
const key = /^[A-Za-z_][A-Za-z0-9_]*$/

module.exports = exports = class Schema {
  constructor(opts = {}) {
    const { roles } = opts

    if (!Array.isArray(roles) || roles.length !== 2) {
      throw SchemaError.INVALID_ROLES('A schema has exactly two roles')
    }

    for (const role of roles) validateName(role, 'role')

    if (roles[0] === roles[1]) {
      throw SchemaError.INVALID_ROLES(`Both roles are named '${roles[0]}'`)
    }

    this._roles = [...roles]
    this._types = new Map()
    this._commands = new Map()
    this._namespace = ''
  }

  get roles() {
    return [...this._roles]
  }

  use(namespace, declare) {
    validateName(namespace, 'namespace')

    // A view of the same schema, which names everything declared through it within the namespace.
    const scope = Object.create(this)

    scope._namespace = this._namespace + namespace + '/'

    declare(scope)
  }

  struct(name, fields) {
    name = this._defineType(name)

    // Every value then encodes to at least one byte, so that each value of a stream is a chunk.
    if (!Array.isArray(fields) || fields.length === 0) {
      throw SchemaError.INVALID_TYPE(`Struct '${name}' has no fields`)
    }

    this._types.set(name, {
      kind: 'struct',
      name,
      fields: this._parseFields(fields, `struct '${name}'`)
    })
  }

  variant(name, opts = {}) {
    const { tag, branches } = opts

    name = this._defineType(name)
    validateKey(tag, `tag of variant '${name}'`)

    if (!Array.isArray(branches) || branches.length === 0) {
      throw SchemaError.INVALID_TYPE(`Variant '${name}' has no branches`)
    }

    const values = new Set()

    this._types.set(name, {
      kind: 'variant',
      name,
      tag,
      branches: branches.map((branch) => {
        const { value, fields = [] } = branch

        validateValue(value, `branch of variant '${name}'`)

        if (values.has(value)) {
          throw SchemaError.DUPLICATE_NAME(`Variant '${name}' has the branch '${value}' twice`)
        }

        values.add(value)

        const where = `branch '${value}' of variant '${name}'`

        if (!Array.isArray(fields)) {
          throw SchemaError.INVALID_TYPE(`The fields of ${where} are not an array`)
        }

        if (fields.some((field) => field.name === tag)) {
          throw SchemaError.DUPLICATE_NAME(`A field of ${where} is named after the tag '${tag}'`)
        }

        return { value, fields: this._parseFields(fields, where) }
      })
    })
  }

  union(name, types) {
    name = this._defineType(name)

    if (!Array.isArray(types) || types.length < 2) {
      throw SchemaError.INVALID_TYPE(`Union '${name}' has fewer than two types`)
    }

    this._types.set(name, {
      kind: 'union',
      name,
      types: types.map((type, i) => this._parseType(type, `type ${i} of union '${name}'`))
    })
  }

  enum(name, values) {
    name = this._defineType(name)

    if (!Array.isArray(values) || values.length === 0) {
      throw SchemaError.INVALID_TYPE(`Enum '${name}' has no values`)
    }

    const names = new Set()

    for (const value of values) {
      validateValue(value, `enum '${name}'`)

      if (names.has(value)) {
        throw SchemaError.DUPLICATE_NAME(`Enum '${name}' has the value '${value}' twice`)
      }

      names.add(value)
    }

    this._types.set(name, { kind: 'enum', name, values: [...values] })
  }

  fromJSONSchema(name, json) {
    validateName(name, 'type')

    return importJSONSchema(this, name, json)
  }

  request(name, opts = {}) {
    const { server, request = null, response = null } = opts

    name = this._defineCommand(name, server)

    this._commands.set(name, {
      kind: 'request',
      name,
      server,
      request: this._parsePayload(request, `request of '${name}'`),
      response: this._parsePayload(response, `response of '${name}'`)
    })
  }

  event(name, opts = {}) {
    const { server, data = null } = opts

    name = this._defineCommand(name, server)

    this._commands.set(name, {
      kind: 'event',
      name,
      server,
      data: data === null ? null : this._parseType(data, `data of '${name}'`)
    })
  }

  toJSON() {
    const types = [...this._types.values()].sort(byName).map((type) => {
      switch (type.kind) {
        case 'enum':
          return { ...type, values: [...type.values] }

        case 'struct':
          return {
            ...type,
            fields: this._resolveFields(type.fields, `struct '${type.name}'`)
          }

        case 'union':
          return this._resolveUnion(type)

        case 'variant':
          return {
            ...type,
            branches: type.branches.map((branch) => ({
              value: branch.value,
              fields: this._resolveFields(
                branch.fields,
                `branch '${branch.value}' of variant '${type.name}'`
              )
            }))
          }
      }
    })

    checkFinite(types)
    checkNamespaces(this._commands.keys())

    const commands = [...this._commands.values()].sort(byName).map((command, id) => {
      const { kind, name, server } = command
      const client = this._roles.find((role) => role !== server)
      const base = { id, kind, name, server, client }

      if (kind === 'event') {
        return { ...base, data: command.data && this._resolve(command.data, `data of '${name}'`) }
      }

      return {
        ...base,
        request: this._resolvePayload(command.request, `request of '${name}'`),
        response: this._resolvePayload(command.response, `response of '${name}'`)
      }
    })

    return { roles: [...this._roles], types, commands }
  }

  _defineType(name) {
    validateName(name, 'type', qualified)

    if (primitives.has(name)) {
      throw SchemaError.DUPLICATE_NAME(`Type '${name}' is a primitive`)
    }

    name = this._namespace + name

    if (this._types.has(name)) {
      throw SchemaError.DUPLICATE_NAME(`Type '${name}' is already defined`)
    }

    return name
  }

  _hasType(name) {
    return this._types.has(this._namespace + name)
  }

  _defineCommand(name, server) {
    validateName(name, 'command', qualified)

    name = this._namespace + name

    if (this._commands.has(name)) {
      throw SchemaError.DUPLICATE_NAME(`Command '${name}' is already defined`)
    }

    if (!this._roles.includes(server)) {
      throw SchemaError.UNKNOWN_ROLE(`Command '${name}' is served by unknown role '${server}'`)
    }

    return name
  }

  _parseFields(fields, where) {
    const names = new Set()

    return fields.map((field) => {
      validateKey(field.name, `field name in ${where}`)

      if (names.has(field.name)) {
        throw SchemaError.DUPLICATE_NAME(`The ${where} has two fields named '${field.name}'`)
      }

      names.add(field.name)

      return {
        name: field.name,
        type: this._parseType(field.type, `field '${field.name}' of ${where}`)
      }
    })
  }

  _parseType(type, where) {
    if (typeof type === 'string') {
      validateName(type, 'type', qualified)

      return primitives.has(type)
        ? { kind: 'primitive', name: type }
        : { kind: 'reference', name: this._namespace + type }
    }

    const keys = type !== null && typeof type === 'object' ? Object.keys(type) : []

    if (keys.length !== 1) throw SchemaError.INVALID_TYPE(`Invalid type in ${where}`)

    const [kind] = keys

    switch (kind) {
      case 'array':
      case 'record':
        return { kind, type: this._parseType(type[kind], where) }

      case 'optional': {
        const inner = this._parseType(type.optional, where)

        // Most target languages cannot tell an absent value from an absent optional value.
        if (inner.kind === 'optional') {
          throw SchemaError.INVALID_TYPE(`Nested optional in ${where}`)
        }

        return { kind, type: inner }
      }

      default:
        throw SchemaError.INVALID_TYPE(`Invalid type in ${where}`)
    }
  }

  _parsePayload(payload, where) {
    if (payload === null) return null

    if (typeof payload === 'object' && 'stream' in payload) {
      if (Object.keys(payload).length !== 1) {
        throw SchemaError.INVALID_TYPE(`Invalid stream in ${where}`)
      }

      const type = this._parseType(payload.stream, where)

      // A null chunk ends a stream in several target languages, JavaScript included.
      if (type.kind === 'optional') {
        throw SchemaError.INVALID_TYPE(`Optional stream chunks in ${where}`)
      }

      return { stream: true, type }
    }

    return { stream: false, type: this._parseType(payload, where) }
  }

  _resolve(type, where) {
    switch (type.kind) {
      case 'primitive':
        return { kind: 'primitive', name: type.name }

      case 'reference': {
        const definition = this._types.get(type.name)

        if (definition === undefined) {
          throw SchemaError.UNKNOWN_TYPE(`Unknown type '${type.name}' in ${where}`)
        }

        return { kind: definition.kind, name: type.name }
      }

      default:
        return { kind: type.kind, type: this._resolve(type.type, where) }
    }
  }

  _resolveUnion(union) {
    const types = union.types.map((type, i) =>
      this._resolve(type, `type ${i} of union '${union.name}'`)
    )

    const kinds = new Map()

    for (const [i, type] of types.entries()) {
      const kind = kindOf(type)

      if (kind === null || kind === 'any') {
        const what = { primitive: 'any JSON value', union: 'a union', optional: 'optional' }[
          type.kind
        ]

        throw SchemaError.INVALID_TYPE(
          `Type ${i} of union '${union.name}' is ${what}, so it cannot be told apart from the others`
        )
      }

      if (kinds.has(kind)) {
        throw SchemaError.INVALID_TYPE(
          `Types ${kinds.get(kind)} and ${i} of union '${union.name}' are both of the kind '${kind}'`
        )
      }

      kinds.set(kind, i)
    }

    return { kind: 'union', name: union.name, types }
  }

  _resolveFields(fields, where) {
    return fields.map((field) => ({
      name: field.name,
      type: this._resolve(field.type, `field '${field.name}' of ${where}`)
    }))
  }

  _resolvePayload(payload, where) {
    if (payload === null) return null

    return { stream: payload.stream, type: this._resolve(payload.type, where) }
  }
}

exports.errors = SchemaError

function validateName(name, what, pattern = identifier) {
  if (typeof name !== 'string' || !pattern.test(name)) {
    throw SchemaError.INVALID_NAME(`Invalid ${what} name '${name}', expected kebab-case`)
  }
}

function validateKey(name, what) {
  if (typeof name !== 'string' || !key.test(name)) {
    throw SchemaError.INVALID_NAME(`Invalid ${what} '${name}', expected letters, digits and '_'`)
  }
}

function validateValue(value, what) {
  if (typeof value !== 'string' || value.length === 0) {
    throw SchemaError.INVALID_NAME(`Invalid value '${value}' in ${what}, expected a string`)
  }
}

// A value must end, so a struct or variant that always contains itself, directly or through other
// types, has no value that can be encoded. Arrays and optionals can be empty, and a variant needs
// only one branch that ends.
function checkFinite(types) {
  const named = types.filter((type) => type.kind !== 'enum')
  const finite = new Set()

  const endsSometimes = {
    struct: (type) => allEnd(type.fields),
    union: (type) => type.types.some(ends),
    variant: (type) => type.branches.some((branch) => allEnd(branch.fields))
  }

  const ends = (type) => !(type.kind in endsSometimes) || finite.has(type.name)
  const allEnd = (fields) => fields.every((field) => ends(field.type))

  let changed = true

  while (changed) {
    changed = false

    for (const type of named) {
      if (!finite.has(type.name) && endsSometimes[type.kind](type)) {
        finite.add(type.name)
        changed = true
      }
    }
  }

  for (const type of named) {
    if (!finite.has(type.name)) {
      throw SchemaError.RECURSIVE_TYPE(
        `Every value of ${type.kind} '${type.name}' contains itself or another such value, so none can end`
      )
    }
  }
}

// Each namespace becomes an object with the methods of its commands, so no command may share its
// name with a namespace next to it.
function checkNamespaces(names) {
  names = [...names]

  const namespaces = new Set(
    names.flatMap((name) => {
      const parts = name.split('/')

      return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/'))
    })
  )

  for (const name of names) {
    if (namespaces.has(name)) {
      throw SchemaError.DUPLICATE_NAME(`Command '${name}' has the name of a namespace`)
    }
  }
}

function byName(a, b) {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0
}
