import type { ResponseDefinition } from '@api-scenario-studio/model';
import type { DeepReadonly } from '@api-scenario-studio/storage';
import { contentMode, prepareResponse, staticHeaders } from './http-message.js';
import type { PreparedResponse } from './http-message.js';
import { RuntimeFailure } from './limits.js';
import type { WorkBudget } from './limits.js';
import { prepareTemplates, TemplateEvaluator, TemplateFailure } from './templates.js';
import type { Namespaces, PreparedTemplates } from './templates.js';

export type ResponsePlan = PreparedResponse | {
  readonly definition: DeepReadonly<ResponseDefinition>;
  readonly templates: PreparedTemplates;
};

export function prepareResponsePlan(
  definition: DeepReadonly<ResponseDefinition>, work: WorkBudget, pinned: boolean, refuse: (detail: string) => Error,
): ResponsePlan {
  if (definition.bodyTemplate === undefined && definition.headerTemplates === undefined) {
    return prepareResponse(definition, staticHeaders(definition.headers, 'response', refuse), definition.body, refuse);
  }
  // Snapshot definitions are immutable. Own the input when using the legacy service-only entry point.
  const owned = pinned ? definition : structuredClone(definition);
  const templates = prepareTemplates(owned, undefined, work);
  const evaluator = new TemplateEvaluator(templates, {}, work);
  const minimumHeaders = evaluator.headers('response', true, refuse);
  const body = templates.tokens.size === 0
    ? evaluator.body(contentMode(minimumHeaders.get('content-type')?.[0] ?? '') === 'text') : owned.body;
  const minimum = prepareResponse(owned, minimumHeaders, body, refuse);
  if (templates.tokens.size === 0) return minimum;
  return { definition: owned, templates };
}

export function renderResponse(plan: ResponsePlan, sources: Namespaces, work: WorkBudget): PreparedResponse {
  if (!('templates' in plan)) {
    work.bulk(plan.workBytes);
    return plan;
  }
  try {
    const evaluator = new TemplateEvaluator(plan.templates, sources, work);
    const headers = evaluator.headers('response');
    const body = evaluator.body(contentMode(headers.get('content-type')?.[0] ?? '') === 'text');
    const response = prepareResponse(plan.definition, headers, body, () => new TemplateFailure('HTTP_ADMISSION'));
    work.bulk(response.workBytes);
    return response;
  } catch (error) {
    if (error instanceof TemplateFailure) throw new RuntimeFailure('RESPONSE_RENDER_FAILED');
    throw error;
  }
}
