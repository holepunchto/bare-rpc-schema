const SchemaError = require('./errors')
const { primitives } = require('./kinds')

// Keywords that do not change the shape of a value. `isUnsigned()` still reads `minimum` and
// `exclusiveMinimum` to pick between a signed and an unsigned integer.
const ignored = new Set([
  '$schema',
  '$id',
  '$comment',
  'title',
  'description',
  'default',
  'examples',
  'deprecated',
  'readOnly',
  'writeOnly',
  'format',
  'pattern',
  'minLength',
  'maxLength',
  'minItems',
  'maxItems',
  'uniqueItems',
  'multipleOf',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'contentEncoding',
  'contentMediaType',
  'propertyNames'
])

const definition = /^#\/(\$defs|definitions)\/([^/]+)$/

// Declarations are shared by every import into a schema, so that a shape repeated across imports,
// as Zod repeats them, becomes one type.
const typesBySchema = new WeakMap()

module.exports = function importJSONSchema(schema, name, json) {
  if (schema._types.has(name)) {
    throw SchemaError.DUPLICATE_NAME(`Type '${name}' is already defined`)
  }

  return new Importer(schema, json).reference('#', '#', name)
}

class Importer {
  constructor(schema, root) {
    if (!typesBySchema.has(schema)) typesBySchema.set(schema, new Map())

    this.schema = schema
    this.root = root
    this.types = typesBySchema.get(schema)
    this.refs = new Map()
    this.claimed = new Set()
    // Names that a reference has handed out already, and so must not be swapped for an equal type.
    this.fixed = new Set()
  }

  convert(json, name, pointer) {
    if (json === true) return 'json'

    if (json === null || typeof json !== 'object' || Array.isArray(json)) {
      throw unsupported('a schema that is not an object', pointer)
    }

    if ('x-bare-rpc' in json) return json['x-bare-rpc']

    if (typeof json.title === 'string' && !this.fixed.has(name)) name = kebab(json.title)

    if (isAny(json)) return 'json'

    if (json.$ref !== undefined) return this.reference(json.$ref, pointer)

    for (const keyword of ['allOf', 'not', 'if', 'prefixItems', 'patternProperties']) {
      if (keyword in json) throw unsupported(`'${keyword}'`, pointer)
    }

    const keyword = unionKeyword(json)

    if (keyword !== null) return this.union(json[keyword], name, `${pointer}/${keyword}`)

    if ('const' in json) return this.literals([json.const], name, pointer)
    if (json.enum) return this.literals(json.enum, name, pointer)

    let type = json.type

    if (Array.isArray(type)) {
      const types = type.filter((t) => t !== 'null')

      if (types.length === 0) throw unsupported('a value that is always null', pointer)

      if (types.length > 1 || types.length < type.length) {
        return this.union(
          type.map((t) => ({ ...json, type: t })),
          name,
          pointer
        )
      }

      type = types[0]
    }

    switch (type) {
      case 'boolean':
        return 'bool'
      case 'string':
        return 'string'
      case 'number':
        return 'float64'
      case 'integer':
        return isUnsigned(json) ? 'uint' : 'int'
      case 'array':
        if (json.items === undefined) throw unsupported('an array without items', pointer)
        return { array: this.convert(json.items, `${name} item`, `${pointer}/items`) }
      case 'object':
        return this.object(json, name, pointer)
      case 'null':
        throw unsupported('a value that is always null', pointer)
      default:
        throw unsupported(`the type '${type}'`, pointer)
    }
  }

  object(json, name, pointer) {
    const extra = json.additionalProperties
    const properties = Object.keys(json.properties || {}).length > 0

    if (!properties && extra === false) throw unsupported('an object that is always empty', pointer)

    if (extra !== undefined && extra !== false) {
      // The extra keys of an object, as of `z.looseObject()`, are kept only by encoding it whole.
      if (properties) return 'json'

      return {
        record: this.convert(extra, `${name} value`, `${pointer}/additionalProperties`)
      }
    }

    if (!properties) return { record: 'json' }

    const type = this.claim(name)
    const fields = this.fields(json, type, pointer)

    if (fields.length === 0) throw unsupported('an object without properties', pointer)

    return this.define('struct', type, fields)
  }

  fields(json, name, pointer, skip = null) {
    const required = new Set(json.required || [])
    const fields = []

    for (const [key, property] of Object.entries(json.properties || {})) {
      // A property that can never be given, such as one of `z.never()`, is left out.
      if (key === skip || isNever(property)) continue

      const type = this.convert(property, `${name} ${key}`, `${pointer}/properties/${key}`)

      fields.push({ name: key, type: required.has(key) ? type : optional(type) })
    }

    return fields
  }

  union(branches, name, pointer) {
    branches = flatten(branches)

    const present = branches.filter((branch) => branch.type !== 'null')

    if (present.length === 0) throw unsupported('a value that is always null', pointer)

    const nullable = present.length < branches.length

    const groups = new Map()

    for (const branch of present) {
      const kind = this.kindOf(branch)

      // A branch that accepts any value makes the whole union accept any value.
      if (kind === 'any') return 'json'

      const key = kind === 'other' ? Symbol('other') : kind

      if (!groups.has(key)) groups.set(key, [])

      groups.get(key).push(branch)
    }

    let type

    if (groups.size === 1) {
      type = this.group(present, name, pointer)
    } else {
      type = this.claim(name)

      const types = [...groups.values()].map((group) => this.group(group, `${type} value`, pointer))

      type = this.define('union', type, types)
    }

    return nullable ? optional(type) : type
  }

  // Branches of the same kind of JSON value become one type: literals an enum, numbers the number
  // that holds them all, and objects a variant.
  group(branches, name, pointer) {
    if (branches.length === 1) return this.convert(branches[0], name, pointer)

    const kind = this.kindOf(branches[0])
    const literals = branches.every((branch) => literalValues(branch) !== null)

    switch (kind) {
      case 'string':
        return literals ? this.literals(branches.flatMap(literalValues), name, pointer) : 'string'
      case 'boolean':
        return 'bool'
      case 'number':
        if (literals) return this.literals(branches.flatMap(literalValues), name, pointer)
        if (branches.some((branch) => branch.type === 'number')) return 'float64'
        return branches.every((b) => isUnsigned(b) || ('const' in b && b.const >= 0))
          ? 'uint'
          : 'int'
      case 'object':
        return this.variant(branches, name, pointer)
      default:
        throw unsupported(`a union with several branches of the kind '${kind}'`, pointer)
    }
  }

  kindOf(json, seen = new Set()) {
    if (json === true || isAny(json)) return 'any'
    if (typeof json['x-bare-rpc'] === 'string') return primitives.get(json['x-bare-rpc']) ?? 'other'

    if (json.$ref !== undefined) {
      if (seen.has(json.$ref)) return 'other'

      seen.add(json.$ref)

      const target = this.target(json.$ref)

      return target === undefined ? 'other' : this.kindOf(target, seen)
    }

    if ('const' in json) return literalKind(json.const)
    if (Array.isArray(json.enum) && json.enum.length > 0) return literalKind(json.enum[0])

    switch (json.type) {
      case 'string':
      case 'boolean':
      case 'array':
      case 'object':
        return json.type
      case 'integer':
      case 'number':
        return 'number'
    }

    if (json.properties || json.additionalProperties) return 'object'

    return 'other'
  }

  variant(branches, name, pointer) {
    const tag = findTag(branches)

    if (tag === null) {
      throw unsupported('a union without a tag that tells its branches apart', pointer)
    }

    for (const [i, branch] of branches.entries()) {
      const extra = branch.additionalProperties

      if (extra !== undefined && extra !== false) {
        throw unsupported('an object with extra keys', `${pointer}/${i}`)
      }
    }

    const type = this.claim(name)

    return this.define('variant', type, {
      tag,
      // A branch with several values of the tag, such as aliases, becomes a branch for each value,
      // so that the value is kept.
      branches: branches.flatMap((branch, i) =>
        tagValues(branch.properties[tag]).map((value) => ({
          value,
          fields: this.fields(branch, `${type} ${value}`, `${pointer}/${i}`, tag)
        }))
      )
    })
  }

  literals(values, name, pointer) {
    if (values.every((value) => typeof value === 'string')) {
      return this.define('enum', this.claim(name), [...new Set(values)])
    }

    if (values.every(Number.isInteger)) return values.every((v) => v >= 0) ? 'uint' : 'int'
    if (values.every((value) => typeof value === 'number')) return 'float64'
    if (values.every((value) => typeof value === 'boolean')) return 'bool'

    throw unsupported('literals of different types', pointer)
  }

  reference(ref, pointer, name = null) {
    const existing = this.refs.get(ref)

    if (existing !== undefined) return existing

    const match = definition.exec(ref)

    if (ref !== '#' && match === null) throw unsupported(`the reference '${ref}'`, pointer)

    const target = this.target(ref)

    if (target === undefined) {
      throw SchemaError.UNKNOWN_TYPE(`Unknown reference '${ref}' at ${pointer}`)
    }

    name = this.claim(name ?? match[2])

    // Hand out the name before converting, so that a definition can refer to itself.
    this.refs.set(ref, name)
    this.fixed.add(name)

    const type = this.convert(target, name, ref)

    this.fixed.delete(name)

    if (type !== name) {
      this.refs.set(ref, type)
      this.claimed.delete(name)
    }

    return type
  }

  target(ref) {
    if (ref === '#') return this.root

    const match = definition.exec(ref)

    return match === null ? undefined : this.root[match[1]]?.[match[2]]
  }

  // Claim a name for a type, before converting what the type contains.
  claim(name) {
    name = kebab(name)

    if (this.fixed.has(name)) return name

    let candidate = name

    for (let i = 2; this.isTaken(candidate); i++) candidate = name + i

    this.claimed.add(candidate)

    return candidate
  }

  // Declare a type under its claimed name, or give up the name for an equal type.
  define(kind, name, declaration) {
    const key = JSON.stringify([kind, declaration])
    const existing = this.types.get(key)

    if (existing !== undefined && !this.fixed.has(name)) {
      this.claimed.delete(name)

      return existing
    }

    if (existing === undefined) this.types.set(key, name)

    this.schema[kind](name, declaration)

    return name
  }

  isTaken(name) {
    return this.claimed.has(name) || this.schema._types.has(name) || primitives.has(name)
  }
}
function findTag(branches) {
  if (!branches.every((b) => b.type === 'object' && b.properties)) return null

  for (const key of Object.keys(branches[0].properties)) {
    const values = branches.map((b) => b.properties[key] && tagValues(b.properties[key]))

    if (values.some((v) => v === null || v === undefined)) continue

    const flat = values.flat()

    if (new Set(flat).size === flat.length) return key
  }

  return null
}

function tagValues(json) {
  const values = literalValues(json)

  return values !== null && values.every((v) => typeof v === 'string') ? values : null
}

function isAny(json) {
  return Object.keys(json).every((k) => ignored.has(k) || k.startsWith('x-'))
}

function literalValues(json) {
  return 'const' in json ? [json.const] : Array.isArray(json.enum) ? json.enum : null
}

function unionKeyword(json) {
  return json.anyOf ? 'anyOf' : json.oneOf ? 'oneOf' : null
}

function literalKind(value) {
  if (typeof value === 'string') return 'string'
  if (typeof value === 'number') return 'number'
  if (typeof value === 'boolean') return 'boolean'
  return 'other'
}

function flatten(branches) {
  return branches.flatMap((branch) => {
    if (Array.isArray(branch.type)) return flatten(branch.type.map((type) => ({ ...branch, type })))

    const keyword = unionKeyword(branch)
    const keys = Object.keys(branch).filter((k) => !ignored.has(k))

    return keyword !== null && keys.length === 1 ? flatten(branch[keyword]) : [branch]
  })
}

function optional(type) {
  return typeof type === 'object' && 'optional' in type ? type : { optional: type }
}

function isUnsigned(json) {
  return (
    (typeof json.minimum === 'number' && json.minimum >= 0) ||
    (typeof json.exclusiveMinimum === 'number' && json.exclusiveMinimum >= -1)
  )
}

function isNever(json) {
  return json !== null && typeof json === 'object' && 'not' in json && isEmpty(json.not)
}

function isEmpty(json) {
  return (
    json === true || (json !== null && typeof json === 'object' && Object.keys(json).length === 0)
  )
}

function kebab(string) {
  const words = string
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '')

  const merged = []

  for (const word of words) {
    if (/^[0-9]/.test(word) && merged.length > 0) merged[merged.length - 1] += word
    else merged.push(word)
  }

  if (merged.length === 0 || /^[0-9]/.test(merged[0])) merged.unshift('type')

  return merged.join('-')
}

function unsupported(what, pointer) {
  return SchemaError.INVALID_TYPE(`Unsupported JSON Schema at ${pointer}: ${what}`)
}
