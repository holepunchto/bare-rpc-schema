const test = require('brittle')
const Schema = require('..')

test('objects become structs, with nested objects named after their path', (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  const type = schema.fromJSONSchema('user', {
    type: 'object',
    properties: {
      userName: { type: 'string' },
      age: { type: 'integer', minimum: 0, maximum: 150 },
      balance: { type: 'integer', minimum: -9007199254740991, maximum: 9007199254740991 },
      rating: { type: 'number' },
      role: { type: 'string', enum: ['admin', 'member'] },
      nickname: { anyOf: [{ type: 'string' }, { type: 'null' }] },
      tags: { type: 'array', items: { type: 'string' } },
      address: {
        type: 'object',
        properties: { postal_code: { type: 'integer', minimum: 0 } },
        required: ['postal_code']
      }
    },
    required: ['userName', 'age', 'balance', 'rating', 'role', 'nickname', 'tags']
  })

  t.is(type, 'user')

  const types = new Map(schema.toJSON().types.map((type) => [type.name, type]))

  t.alike(
    types.get('user').fields.map((field) => [field.name, field.type]),
    [
      ['userName', { kind: 'primitive', name: 'string' }],
      ['age', { kind: 'primitive', name: 'uint' }],
      ['balance', { kind: 'primitive', name: 'int' }],
      ['rating', { kind: 'primitive', name: 'float64' }],
      ['role', { kind: 'enum', name: 'user-role' }],
      ['nickname', { kind: 'optional', type: { kind: 'primitive', name: 'string' } }],
      ['tags', { kind: 'array', type: { kind: 'primitive', name: 'string' } }],
      ['address', { kind: 'optional', type: { kind: 'struct', name: 'user-address' } }]
    ]
  )
  t.alike(types.get('user-address').fields, [
    { name: 'postal_code', type: { kind: 'primitive', name: 'uint' } }
  ])
})

test('unions tagged by a constant property become variants, one branch per tag value', (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.fromJSONSchema('payment', {
    oneOf: [
      {
        type: 'object',
        properties: {
          type: { const: 'payment' },
          method: { type: 'string', enum: ['card', 'credit-card'] },
          last4: { type: 'integer', minimum: 0 }
        },
        required: ['type', 'method', 'last4']
      },
      {
        type: 'object',
        properties: {
          type: { const: 'payment' },
          method: { const: 'cash' },
          change: { type: 'integer', minimum: 0 }
        },
        required: ['type', 'method']
      }
    ]
  })

  const [payment] = schema.toJSON().types.filter((type) => type.kind === 'variant')

  t.is(payment.tag, 'method')
  t.alike(
    payment.branches.map((branch) => [branch.value, branch.fields.map((field) => field.name)]),
    [
      ['card', ['type', 'last4']],
      ['credit-card', ['type', 'last4']],
      ['cash', ['type', 'change']]
    ]
  )
})

test('references, including recursive ones, become named types', (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  const type = schema.fromJSONSchema('tree', {
    $ref: '#/$defs/Node',
    $defs: {
      Node: {
        type: 'object',
        properties: {
          value: { type: 'integer' },
          children: { type: 'array', items: { $ref: '#/$defs/Node' } }
        },
        required: ['value', 'children']
      }
    }
  })

  t.is(type, 'node')
  t.alike(schema.toJSON().types[0].fields[1].type, {
    kind: 'array',
    type: { kind: 'struct', name: 'node' }
  })
})

test('equal shapes become one type', (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  const address = {
    type: 'object',
    properties: { city: { type: 'string' } },
    required: ['city']
  }

  schema.fromJSONSchema('first', {
    type: 'object',
    properties: { address: { ...address, description: 'Where to ship' } },
    required: ['address']
  })
  schema.fromJSONSchema('second', {
    type: 'object',
    properties: { address },
    required: ['address']
  })

  t.alike(
    schema.toJSON().types.map((type) => type.name),
    ['first', 'first-address', 'second']
  )
})

test('properties that can never be given are left out', (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.fromJSONSchema('options', {
    type: 'object',
    properties: { limit: { type: 'integer' }, legacy: { not: {} } }
  })

  t.alike(
    schema.toJSON().types[0].fields.map((field) => field.name),
    ['limit']
  )
})

test('x-bare-rpc gives the type to use', (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.fromJSONSchema('frame', {
    type: 'object',
    properties: {
      width: { type: 'integer', 'x-bare-rpc': 'uint16' },
      pixels: { type: 'string', contentEncoding: 'base64', 'x-bare-rpc': 'buffer' }
    },
    required: ['width', 'pixels']
  })

  t.alike(
    schema.toJSON().types[0].fields.map((field) => field.type.name),
    ['uint16', 'buffer']
  )
})

test('any value becomes json, and extra keys a record', (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.fromJSONSchema('document', {
    type: 'object',
    properties: {
      headers: { type: 'object', propertyNames: { type: 'string' }, additionalProperties: {} },
      counts: { type: 'object', additionalProperties: { type: 'integer', minimum: 0 } },
      metadata: {
        type: 'object',
        properties: { version: { const: 'v1' } },
        additionalProperties: {}
      },
      body: {}
    },
    required: ['headers', 'counts', 'metadata', 'body']
  })

  t.alike(
    schema.toJSON().types[0].fields.map((field) => [field.name, field.type]),
    [
      ['headers', { kind: 'record', type: { kind: 'primitive', name: 'json' } }],
      ['counts', { kind: 'record', type: { kind: 'primitive', name: 'uint' } }],
      ['metadata', { kind: 'primitive', name: 'json' }],
      ['body', { kind: 'primitive', name: 'json' }]
    ]
  )
})

test('unions of different kinds of value become unions, grouping each kind', (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.fromJSONSchema('contact', {
    anyOf: [
      { type: 'string', enum: ['phone', 'email'] },
      { const: 'none' },
      { type: 'array', items: { type: 'string' } },
      { type: 'object', properties: { kind: { const: 'postal' }, city: { type: 'string' } } },
      { type: 'object', properties: { kind: { const: 'in-person' } } },
      { type: 'null' }
    ]
  })

  const types = new Map(schema.toJSON().types.map((type) => [type.name, type]))

  t.alike(types.get('contact').types, [
    { kind: 'enum', name: 'contact-value' },
    { kind: 'array', type: { kind: 'primitive', name: 'string' } },
    { kind: 'variant', name: 'contact-value2' }
  ])
  t.alike(types.get('contact-value').values, ['phone', 'email', 'none'])
})

test('a union with any value becomes json', (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  t.is(
    schema.fromJSONSchema('score', { anyOf: [{ type: 'number' }, {}, { type: 'null' }] }),
    'json'
  )
})

test('unsupported schemas are rejected with where they are', (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  t.exception(
    () =>
      schema.fromJSONSchema('input', {
        type: 'object',
        properties: {
          value: {
            anyOf: [
              { type: 'object', properties: { everyone: { const: true } } },
              { type: 'object', properties: { name: { type: 'string' } } }
            ]
          }
        }
      }),
    /INVALID_TYPE: .*#\/properties\/value\/anyOf: a union without a tag/
  )
  t.exception(
    () =>
      schema.fromJSONSchema('matrix', {
        anyOf: [
          { type: 'array', items: { type: 'number' } },
          { type: 'array', items: { type: 'array', items: { type: 'number' } } }
        ]
      }),
    /INVALID_TYPE: .*several branches of the kind 'array'/
  )
  t.exception(
    () => schema.fromJSONSchema('box', { prefixItems: [] }),
    /INVALID_TYPE: .*'prefixItems'/
  )
})
