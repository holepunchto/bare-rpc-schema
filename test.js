const test = require('brittle')
const Schema = require('.')

require('./test/javascript')
require('./test/json-schema')

test('command ids follow names, not declaration order', (t) => {
  const a = new Schema({ roles: ['host', 'bundle'] })

  a.request('move', { server: 'bundle' })
  a.event('log', { server: 'host' })
  a.request('stop', { server: 'bundle' })

  const b = new Schema({ roles: ['host', 'bundle'] })

  b.request('stop', { server: 'bundle' })
  b.request('move', { server: 'bundle' })
  b.event('log', { server: 'host' })

  t.alike(a.toJSON(), b.toJSON())
  t.alike(
    a.toJSON().commands.map(({ id, name }) => [id, name]),
    [
      [0, 'log'],
      [1, 'move'],
      [2, 'stop']
    ]
  )
})

test('commands name the role on each side', (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.request('move', { server: 'bundle' })
  schema.event('log', { server: 'host' })

  const [log, move] = schema.toJSON().commands

  t.is(log.server, 'host')
  t.is(log.client, 'bundle')
  t.is(move.server, 'bundle')
  t.is(move.client, 'host')
})

test('types resolve to their kind, including types declared later', (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.request('move', {
    server: 'bundle',
    request: { array: 'point' },
    response: { stream: 'status' }
  })
  schema.struct('point', [
    { name: 'x', type: 'int' },
    { name: 'label', type: { optional: 'string' } }
  ])
  schema.enum('status', ['idle', 'busy'])

  const { types, commands } = schema.toJSON()

  t.alike(types[0].fields, [
    { name: 'x', type: { kind: 'primitive', name: 'int' } },
    { name: 'label', type: { kind: 'optional', type: { kind: 'primitive', name: 'string' } } }
  ])
  t.alike(commands[0].request, {
    stream: false,
    type: { kind: 'array', type: { kind: 'struct', name: 'point' } }
  })
  t.alike(commands[0].response, { stream: true, type: { kind: 'enum', name: 'status' } })
})

test('omitted data resolves to null', (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.request('ping', { server: 'bundle' })
  schema.event('tick', { server: 'host' })

  const [ping, tick] = schema.toJSON().commands

  t.is(ping.request, null)
  t.is(ping.response, null)
  t.is(tick.data, null)
})

test('unknown types are reported once the schema is resolved', (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.struct('point', [{ name: 'tag', type: { array: 'label' } }])

  t.exception(() => schema.toJSON(), /UNKNOWN_TYPE: .*'label'.*field 'tag' of struct 'point'/)
})

test('structs may only contain themselves through an array or optional', (t) => {
  const finite = new Schema({ roles: ['host', 'bundle'] })

  finite.struct('node', [
    { name: 'children', type: { array: 'node' } },
    { name: 'parent', type: { optional: 'node' } }
  ])

  t.execution(() => finite.toJSON())

  const infinite = new Schema({ roles: ['host', 'bundle'] })

  infinite.struct('a', [{ name: 'b', type: 'b' }])
  infinite.struct('b', [{ name: 'a', type: 'a' }])

  t.exception(() => infinite.toJSON(), /RECURSIVE_TYPE/)
})

test('variants resolve with their tag and branches in order', (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.variant('source', {
    tag: 'type',
    branches: [{ value: 'url', fields: [{ name: 'href', type: 'string' }] }, { value: 'file:open' }]
  })

  t.alike(schema.toJSON().types, [
    {
      kind: 'variant',
      name: 'source',
      tag: 'type',
      branches: [
        { value: 'url', fields: [{ name: 'href', type: { kind: 'primitive', name: 'string' } }] },
        { value: 'file:open', fields: [] }
      ]
    }
  ])
})

test('variant branches are distinct and do not reuse the tag as a field', (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  t.exception(
    () => schema.variant('a', { tag: 'type', branches: [{ value: 'x' }, { value: 'x' }] }),
    /DUPLICATE_NAME/
  )
  t.exception(
    () =>
      schema.variant('b', {
        tag: 'type',
        branches: [{ value: 'x', fields: [{ name: 'type', type: 'string' }] }]
      }),
    /DUPLICATE_NAME/
  )
  t.exception(() => schema.variant('c', { tag: 'type', branches: [] }), /INVALID_TYPE/)
  t.exception(
    () => schema.variant('d', { tag: 'my-tag', branches: [{ value: 'x' }] }),
    /INVALID_NAME/
  )
})

test('a variant may contain itself as long as one branch does not', (t) => {
  const finite = new Schema({ roles: ['host', 'bundle'] })

  finite.variant('expr', {
    tag: 'op',
    branches: [
      { value: 'num', fields: [{ name: 'value', type: 'int' }] },
      {
        value: 'add',
        fields: [
          { name: 'left', type: 'expr' },
          { name: 'right', type: 'expr' }
        ]
      }
    ]
  })

  t.execution(() => finite.toJSON())

  const infinite = new Schema({ roles: ['host', 'bundle'] })

  infinite.variant('expr', {
    tag: 'op',
    branches: [{ value: 'neg', fields: [{ name: 'operand', type: 'wrapper' }] }]
  })
  infinite.struct('wrapper', [{ name: 'expr', type: 'expr' }])

  t.exception(() => infinite.toJSON(), /RECURSIVE_TYPE/)
})

test('the types of a union must be told apart by the kind of their values', (t) => {
  const schema = (types) => {
    const schema = new Schema({ roles: ['host', 'bundle'] })

    schema.enum('mode', ['auto'])
    schema.struct('point', [{ name: 'x', type: 'int' }])
    schema.union('value', types)

    return schema
  }

  t.execution(() =>
    schema(['mode', { array: 'string' }, { record: 'uint' }, 'uint8', 'bool', 'buffer']).toJSON()
  )

  t.exception(() => schema(['mode', 'string']).toJSON(), /both of the kind 'string'/)
  t.exception(() => schema(['point', { record: 'uint' }]).toJSON(), /both of the kind 'object'/)
  t.exception(() => schema(['uint', 'float64']).toJSON(), /both of the kind 'number'/)
  t.exception(() => schema(['string', 'json']).toJSON(), /any JSON value/)
  t.exception(() => schema(['uint', { optional: 'string' }]).toJSON(), /is optional/)
})

test('optional types cannot nest or be stream chunks', (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  t.exception(
    () => schema.struct('a', [{ name: 'b', type: { optional: { optional: 'uint' } } }]),
    /INVALID_TYPE/
  )
  t.exception(
    () => schema.request('feed', { server: 'bundle', response: { stream: { optional: 'uint' } } }),
    /INVALID_TYPE/
  )
  t.execution(() =>
    schema.struct('c', [{ name: 'd', type: { optional: { array: { optional: 'uint' } } } }])
  )
})

test('structs without fields and malformed type expressions are rejected', (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  t.exception(() => schema.struct('empty', []), /INVALID_TYPE/)

  t.exception(
    () => schema.struct('a', [{ name: 'b', type: { array: 'uint', optional: 'uint' } }]),
    /INVALID_TYPE/
  )
  t.exception(
    () => schema.request('c', { server: 'bundle', request: { stream: 'uint', array: 'uint' } }),
    /INVALID_TYPE/
  )
})

test('names are kebab-case and unique within their kind', (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.struct('point', [{ name: 'x', type: 'uint' }])

  t.exception(() => schema.struct('Point', [{ name: 'x', type: 'uint' }]), /INVALID_NAME/)
  t.exception(() => schema.event('to-2nd', { server: 'host' }), /INVALID_NAME/)
  t.exception(() => schema.struct('point', [{ name: 'x', type: 'uint' }]), /DUPLICATE_NAME/)
  t.exception(() => schema.enum('string', ['a']), /DUPLICATE_NAME/)
  t.exception(
    () =>
      schema.struct('line', [
        { name: 'from', type: 'point' },
        { name: 'from', type: 'point' }
      ]),
    /DUPLICATE_NAME/
  )
  t.exception(() => schema.enum('status', ['idle', 'idle']), /DUPLICATE_NAME/)

  schema.event('point', { server: 'host' })

  t.exception(() => schema.request('point', { server: 'host' }), /DUPLICATE_NAME/)
})

test('roles are two distinct names, and commands are served by one of them', (t) => {
  t.exception(() => new Schema({ roles: ['host'] }), /INVALID_ROLES/)
  t.exception(() => new Schema({ roles: ['host', 'host'] }), /INVALID_ROLES/)

  const schema = new Schema({ roles: ['host', 'bundle'] })

  t.exception(() => schema.request('move', { server: 'peer' }), /UNKNOWN_ROLE/)
})

test('use() names what a module declares within its namespace', (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  const blobs = (schema) => {
    const [host, bundle] = schema.roles

    schema.struct('blob', [{ name: 'data', type: 'buffer' }])
    schema.request('put', { server: bundle, request: 'blob', response: { optional: 'blob' } })
    schema.event('changed', { server: host })
    schema.use('index', (schema) => schema.request('get', { server: bundle, response: 'string' }))
  }

  schema.use('blobs', blobs)
  schema.use('backup', blobs)
  schema.struct('blob', [{ name: 'id', type: 'string' }])

  const { types, commands } = schema.toJSON()

  t.alike(
    types.map((type) => type.name),
    ['backup/blob', 'blob', 'blobs/blob']
  )
  t.alike(
    commands.map((command) => command.name),
    [
      'backup/changed',
      'backup/index/get',
      'backup/put',
      'blobs/changed',
      'blobs/index/get',
      'blobs/put'
    ]
  )

  const put = commands.find((command) => command.name === 'blobs/put')

  t.alike(put.response.type, { kind: 'optional', type: { kind: 'struct', name: 'blobs/blob' } })

  t.exception(() => schema.use('Blobs', blobs), /INVALID_NAME/)
  t.exception(() => schema.use('blobs/index', blobs), /INVALID_NAME/)
  t.exception(() => schema.use('blobs', blobs), /DUPLICATE_NAME/)
})

test('a command cannot have the name of a namespace next to it', (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.request('blobs', { server: 'bundle' })
  schema.use('blobs', (schema) => schema.request('put', { server: 'bundle' }))

  t.exception(() => schema.toJSON(), /DUPLICATE_NAME/)
})
