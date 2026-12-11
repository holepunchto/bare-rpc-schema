const test = require('brittle')
const { Duplex } = require('bare-stream')
const RPC = require('bare-rpc')
const Schema = require('..')
const generate = require('../lib/javascript')

test('request with structs, enums, arrays and optionals', async (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.struct('point', [
    { name: 'x', type: 'int' },
    { name: 'displayName', type: { optional: 'string' } }
  ])
  schema.enum('status', ['idle', 'busy'])
  schema.struct('report', [
    { name: 'status', type: 'status' },
    { name: 'points', type: { array: 'point' } }
  ])
  schema.request('move', { server: 'bundle', request: { array: 'point' }, response: 'report' })

  const { host } = connect(t, schema, {
    bundle: {
      move(points) {
        return { status: 'busy', points: points.map((p) => ({ ...p, x: p.x * 2 })) }
      }
    }
  })

  t.alike(await host.move([{ x: -3 }, { x: 4, displayName: 'four' }]), {
    status: 'busy',
    points: [
      { x: -6, displayName: null },
      { x: 8, displayName: 'four' }
    ]
  })
})

test('structs may contain themselves through arrays and optionals', async (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.struct('node', [
    { name: 'value', type: 'uint' },
    { name: 'children', type: { array: 'node' } },
    { name: 'next', type: { optional: 'node' } }
  ])
  schema.request('echo', { server: 'bundle', request: 'node', response: 'node' })

  const { host } = connect(t, schema, { bundle: { echo: (node) => node } })

  const tree = {
    value: 1,
    children: [{ value: 2, children: [], next: null }],
    next: { value: 3, children: [], next: null }
  }

  t.alike(await host.echo(tree), tree)
})

test('variants carry their tag in the object', async (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.variant('expr', {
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
  schema.request('evaluate', { server: 'bundle', request: 'expr', response: 'expr' })

  const { host } = connect(t, schema, {
    bundle: {
      evaluate(expr) {
        const value = (e) => (e.op === 'num' ? e.value : value(e.left) + value(e.right))
        return { op: 'num', value: value(expr) }
      }
    }
  })

  const expr = {
    op: 'add',
    left: { op: 'num', value: 2 },
    right: { op: 'add', left: { op: 'num', value: 3 }, right: { op: 'num', value: -1 } }
  }

  t.alike(await host.evaluate(expr), { op: 'num', value: 4 })
  await t.exception(host.evaluate({ op: 'mul' }), /Invalid branch 'mul'/)
})

test('unions, records and json values', async (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.struct('point', [{ name: 'x', type: 'int' }])
  schema.union('value', ['string', 'float64', 'bool', 'buffer', { array: 'value' }, 'point'])
  schema.struct('call', [
    { name: 'value', type: 'value' },
    { name: 'counts', type: { record: 'uint' } },
    { name: 'extra', type: 'json' }
  ])
  schema.request('echo', { server: 'bundle', request: 'call', response: 'call' })

  const { host } = connect(t, schema, { bundle: { echo: (call) => call } })

  const values = ['text', 1.5, false, new Uint8Array([1, 2]), ['nested', [true]], { x: -1 }]

  for (const value of values) {
    const call = { value, counts: { a: 1, b: 2 }, extra: { any: ['json', null] } }
    const echoed = await host.echo(call)

    t.alike(value instanceof Uint8Array ? new Uint8Array(echoed.value) : echoed.value, value)
    t.alike({ ...echoed.counts }, call.counts)
    t.alike(echoed.extra, call.extra)
  }

  await t.exception(
    host.echo({ value: null, counts: {}, extra: null }),
    /Invalid value of union 'value'/
  )
})

test('values are encoded as the README describes', async (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.struct('sample', [
    { name: 'small', type: 'int8' },
    { name: 'label', type: { optional: 'string' } },
    { name: 'state', type: 'state' },
    { name: 'items', type: { array: 'uint16' } },
    { name: 'shape', type: 'shape' }
  ])
  schema.enum('state', ['a', 'b', 'c'])
  schema.variant('shape', {
    tag: 'kind',
    branches: [{ value: 'dot' }, { value: 'circle', fields: [{ name: 'r', type: 'uint8' }] }]
  })
  schema.event('send', { server: 'bundle', data: 'sample' })

  const { Host } = load(schema)
  const [a, b] = pair()

  const received = new Promise((resolve) => {
    new RPC(b, (req) => resolve(req.data))
  })

  new Host(a).send({
    small: -2,
    label: null,
    state: 'c',
    items: [1, 256],
    shape: { kind: 'circle', r: 9 }
  })

  // -2 ZigZags to 3, then none, enum position 2, two little-endian items, then branch 1 and its field.
  t.is(hex(await received), '03000202010000010109')
})

test('events and requests without data', async (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.event('log', { server: 'host', data: 'string' })
  schema.request('ping', { server: 'host' })

  let pings = 0
  let resolveLog
  const log = new Promise((resolve) => {
    resolveLog = resolve
  })

  const { bundle } = connect(t, schema, {
    host: {
      log: (line) => resolveLog(line),
      ping() {
        pings++
      }
    }
  })

  bundle.log('hello')

  t.is(await log, 'hello')
  t.is(await bundle.ping(), undefined)
  t.is(pings, 1)
})

test('response stream', async (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.request('count', { server: 'bundle', request: 'uint', response: { stream: 'uint' } })

  const { host } = connect(t, schema, {
    bundle: {
      *count(n) {
        for (let i = 0; i < n; i++) yield i
      }
    }
  })

  const values = []
  for await (const value of host.count(5)) values.push(value)

  t.alike(values, [0, 1, 2, 3, 4])
})

test('leaving a response stream early stops the handler', async (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.request('forever', { server: 'bundle', response: { stream: 'uint' } })

  let stopped
  const stop = new Promise((resolve) => {
    stopped = resolve
  })

  const { host } = connect(t, schema, {
    bundle: {
      async *forever(req) {
        try {
          for (let i = 0; ; i++) yield i
        } finally {
          stopped(req.signal.aborted)
        }
      }
    }
  })

  for await (const value of host.forever()) {
    if (value === 3) break
  }

  t.is(await stop, true)
})

test('request stream', async (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.request('sum', { server: 'bundle', request: { stream: 'uint' }, response: 'uint' })

  const { host } = connect(t, schema, {
    bundle: {
      async sum(values) {
        let total = 0
        for await (const value of values) total += value
        return total
      }
    }
  })

  t.is(await host.sum([1, 2, 3]), 6)
})

test('an error from the values of a request stream rejects the request', async (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.request('sum', { server: 'bundle', request: { stream: 'uint' }, response: 'uint' })

  const { host } = connect(t, schema, {
    bundle: {
      async sum(values) {
        for await (const value of values) void value
        return 0
      }
    }
  })

  async function* values() {
    yield 1
    throw new Error('broken source')
  }

  await t.exception(host.sum(values()), /broken source/)
})

test('duplex stream', async (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.request('shout', {
    server: 'bundle',
    request: { stream: 'string' },
    response: { stream: 'string' }
  })

  const { host } = connect(t, schema, {
    bundle: {
      async *shout(values) {
        for await (const value of values) yield value.toUpperCase()
      }
    }
  })

  const values = []
  for await (const value of host.shout(['a', 'b'])) values.push(value)

  t.alike(values, ['A', 'B'])
})

test('a handler error rejects the request with its message and code', async (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.request('fail', { server: 'bundle' })

  const { host } = connect(t, schema, {
    bundle: {
      fail() {
        const err = new Error('nope')
        err.code = 'NOPE'
        throw err
      }
    }
  })

  await t.exception(host.fail(), /nope/)

  try {
    await host.fail()
  } catch (err) {
    t.is(err.code, 'NOPE')
  }
})

test('handlers given later replace the earlier ones', async (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.request('name', { server: 'bundle', response: 'string' })

  const { host, bundle } = connect(t, schema, { bundle: null })

  await t.exception(host.name(), /UNKNOWN_COMMAND|Unknown command/)

  bundle.handle({ name: () => 'first' })

  t.is(await host.name(), 'first')

  bundle.handle({ name: () => 'second' })

  t.is(await host.name(), 'second')
})

test('namespaces are objects with the methods and handlers of their commands', async (t) => {
  const schema = new Schema({ roles: ['host', 'bundle'] })

  schema.use('blobs', (schema) => {
    const [host, bundle] = schema.roles

    schema.struct('blob', [{ name: 'data', type: 'string' }])
    schema.request('put', { server: bundle, request: 'blob', response: 'string' })
    schema.event('changed', { server: host, data: 'string' })
    schema.use('index', (schema) => {
      schema.request('list', { server: bundle, response: { stream: 'string' } })
    })
  })
  schema.request('name', { server: 'bundle', response: 'string' })

  const changed = []

  const { host, bundle } = connect(t, schema, {
    host: { blobs: { changed: (id) => changed.push(id) } },
    bundle: null
  })

  bundle.blobs.handle({ put: (blob) => 'put ' + blob.data })
  bundle.blobs.index.handle({
    *list() {
      yield 'a'
      yield 'b'
    }
  })
  bundle.handle({ name: () => 'bundle' })

  t.is(await host.name(), 'bundle', 'the handlers of the namespaces are kept')
  t.is(await host.blobs.put({ data: 'x' }), 'put x')

  const listed = []

  for await (const id of host.blobs.index.list()) listed.push(id)

  t.alike(listed, ['a', 'b'])

  bundle.blobs.changed('x')
  await host.name()

  t.alike(changed, ['x'])

  bundle.handle({ name: () => 'bundle', blobs: {} })

  await t.exception(host.blobs.put({ data: 'x' }), /UNKNOWN_COMMAND|Unknown command/)

  const kept = []

  for await (const id of host.blobs.index.list()) kept.push(id)

  t.alike(kept, ['a', 'b'], 'the handlers of the namespaces left out are kept')
})

test('names that clash in JavaScript are rejected', (t) => {
  const clash = new Schema({ roles: ['host', 'bundle'] })

  clash.struct('bundle', [{ name: 'x', type: 'uint' }])

  t.exception(() => generate(clash), /DUPLICATE_NAME/)

  const then = new Schema({ roles: ['host', 'bundle'] })

  then.request('then', { server: 'bundle' })

  t.exception(() => generate(then), /RESERVED_NAME/)

  const global = new Schema({ roles: ['host', 'bundle'] })

  global.enum('promise', ['a'])

  t.exception(() => generate(global), /RESERVED_NAME/)

  const flattened = new Schema({ roles: ['host', 'bundle'] })

  flattened.struct('blobs-blob', [{ name: 'x', type: 'uint' }])
  flattened.use('blobs', (schema) => schema.struct('blob', [{ name: 'x', type: 'uint' }]))

  t.exception(() => generate(flattened), /DUPLICATE_NAME/)

  const handle = new Schema({ roles: ['host', 'bundle'] })

  handle.use('handle', (schema) => schema.request('get', { server: 'bundle' }))

  t.exception(() => generate(handle), /RESERVED_NAME/)
})

function load(schema) {
  const { source } = generate(schema)
  const module = { exports: {} }

  new Function('require', 'module', 'exports', source)(require, module, module.exports)

  return module.exports
}

function connect(t, schema, handlers) {
  const { Host, Bundle } = load(schema)
  const [a, b] = pair()

  t.teardown(() => {
    a.destroy()
    b.destroy()
  })

  return {
    host: new Host(a, handlers.host || null),
    bundle: new Bundle(b, handlers.bundle || null)
  }
}

function pair() {
  const a = new Duplex({
    write(data, encoding, cb) {
      b.push(data)
      cb(null)
    }
  })

  const b = new Duplex({
    write(data, encoding, cb) {
      a.push(data)
      cb(null)
    }
  })

  return [a, b]
}

function hex(data) {
  return Array.from(data, (byte) => byte.toString(16).padStart(2, '0')).join('')
}
