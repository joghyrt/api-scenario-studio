import type { ResponseDefinition } from '@api-scenario-studio/model';
import type { DeepReadonly } from '@api-scenario-studio/storage';
import { prepareResponse, staticBody, staticHeaders } from './http-message.js';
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
    const headers = staticHeaders(definition.headers, 'response', refuse);
    return prepareResponse(definition, headers, staticBody(definition.body, headers, refuse), refuse);
  }
  // Snapshot definitions are immutable. Own the input when using the legacy service-only entry point.
  const owned = pinned ? definition : structuredClone(definition);
  const templates = prepareTemplates(owned, undefined, work);
  const evaluator = new TemplateEvaluator(templates, {}, work);
  try {
    const headers = evaluator.headers('response', true, refuse);
    const minimum = prepareResponse(owned, headers, evaluator.httpBody(headers, true), refuse);
    work.bulk(minimum.workBytes);
    if (templates.dynamicFields.size === 0) return minimum;
  } catch (error) {
    if (error instanceof TemplateFailure || (error instanceof RuntimeFailure && error.code === 'RESOURCE_LIMIT')) {
      throw refuse('has an inadmissible response template.');
    }
    throw error;
  }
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
    const response = prepareResponse(plan.definition, headers, evaluator.httpBody(headers), () => evaluator.admissionFailure());
    work.bulk(response.workBytes);
    return response;
  } catch (error) {
    if (error instanceof TemplateFailure) throw new RuntimeFailure('RESPONSE_RENDER_FAILED', error.templateDiagnostic);
    throw error;
  }
}
