import type { ScenarioDefinition, ServiceDefinition, WorkspaceManifest } from '@api-scenario-studio/model';

// These literals mirror the maintained checkout manifest, services and scenario.
const manifest = {
  schemaVersion: 1,
  id: 'checkout-demo',
  name: 'Checkout recovery',
  services: ['services/catalog.json', 'services/payments.json'],
  scenarios: ['scenarios/checkout-recovery.json'],
  fixtures: ['fixtures/products.json'],
  defaults: { seed: 42, logicalStart: '2026-01-01T00:00:00.000Z' },
} satisfies WorkspaceManifest;

const catalog = {
  schemaVersion: 1,
  id: 'catalog',
  name: 'Catalog',
  listen: { port: 0 },
  rules: [
    {
      id: 'product-found',
      priority: 100,
      match: { method: 'GET', path: '/products/1' },
      response: {
        status: 200,
        body: { id: 1, name: 'Synthetic notebook', priceMinor: 1299, currency: 'EUR', available: true },
      },
    },
  ],
} satisfies ServiceDefinition;

const payments = {
  schemaVersion: 1,
  id: 'payments',
  name: 'Payments',
  listen: { port: 0 },
  initialState: { phase: 'ready' },
  rules: [
    {
      id: 'temporary-failure',
      priority: 100,
      match: { method: 'POST', path: '/payments', state: [{ pointer: '/phase', op: 'eq', value: 'ready' }] },
      response: { status: 503, body: { code: 'TEMPORARY_FAILURE' } },
      effects: [{ op: 'set', pointer: '/phase', value: 'recovering' }],
    },
    {
      id: 'payment-recovery',
      priority: 100,
      match: { method: 'POST', path: '/payments', state: [{ pointer: '/phase', op: 'eq', value: 'recovering' }] },
      response: { status: 200, body: { paymentId: 'synthetic-payment-1', status: 'accepted' } },
      effects: [{ op: 'set', pointer: '/phase', value: 'complete' }],
    },
  ],
} satisfies ServiceDefinition;

const checkout = {
  schemaVersion: 1,
  id: 'checkout-recovery',
  name: 'Checkout recovery',
  steps: [
    {
      id: 'load-product',
      request: { serviceId: 'catalog', method: 'GET', path: '/products/1', timeoutMs: 2000 },
      assertions: [{ kind: 'status', equals: 200 }],
    },
    {
      id: 'first-payment',
      request: { serviceId: 'payments', method: 'POST', path: '/payments', body: { orderId: 'demo-001' }, timeoutMs: 2000 },
      assertions: [{ kind: 'status', equals: 503 }],
    },
    {
      id: 'retry-payment',
      request: { serviceId: 'payments', method: 'POST', path: '/payments', body: { orderId: 'demo-001' }, timeoutMs: 2000 },
      assertions: [
        { kind: 'status', equals: 200 },
        { kind: 'json', pointer: '/status', op: 'eq', value: 'accepted' },
      ],
    },
  ],
} satisfies ScenarioDefinition;
