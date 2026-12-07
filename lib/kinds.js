// The kind of value of each primitive. A union tells its types apart by the kind of their values, and
// `any` is a kind that no other can be told apart from.
const primitives = new Map([
  ['bool', 'boolean'],
  ['uint', 'number'],
  ['uint8', 'number'],
  ['uint16', 'number'],
  ['uint32', 'number'],
  ['uint64', 'number'],
  ['int', 'number'],
  ['int8', 'number'],
  ['int16', 'number'],
  ['int32', 'number'],
  ['int64', 'number'],
  ['float32', 'number'],
  ['float64', 'number'],
  ['string', 'string'],
  ['buffer', 'buffer'],
  ['json', 'any']
])

exports.primitives = primitives

// The kind of value of a resolved type, or `null` for an optional or a union, which hold values of
// several kinds.
exports.kindOf = function kindOf(type) {
  switch (type.kind) {
    case 'primitive':
      return primitives.get(type.name)
    case 'enum':
      return 'string'
    case 'array':
      return 'array'
    case 'struct':
    case 'variant':
    case 'record':
      return 'object'
    default:
      return null
  }
}
