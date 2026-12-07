import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ControlDiagnostic, ServiceSummary } from '@api-scenario-studio/control-server';
import { childPointer, member, moveElement, raw, readString, scanDraft, scanValue, writeMember } from './draft-source.js';
import type { DraftNode, DraftObject, DraftSource } from './draft-source.js';
import { editText } from './edit-text.js';

type Confirm = (message: string, action: () => void, trigger: HTMLElement) => void;
type Form = {
  source: string;
  write: (node: DraftObject, name: string, value: string | undefined, options?: { from?: string; track?: boolean }) => void;
  confirm: Confirm;
  feedback: (node: DraftObject, name: string) => ReturnType<typeof feedback>;
};
type FieldProps = { form: Form; node: DraftObject; name: string; label: string };

function feedback(pointer: string, prefix: string, diagnostics: readonly ControlDiagnostic[]) {
  const issues = diagnostics.filter(({ location }) => location?.kind === 'field'
    && (location.pointer === pointer || location.pointer.startsWith(pointer + '/')));
  const id = issues.length === 0 ? undefined : prefix + pointer;
  return {
    props: { 'data-draft-pointer': pointer, 'aria-invalid': issues.length > 0 || undefined, 'aria-describedby': id },
    message: id === undefined ? undefined : <span className="edit-field-error" id={id}>
      {[...new Set(issues.map(({ message }) => message))].join(' ')}
    </span>,
  };
}

function TextField({ form, node, name, label, numeric }: FieldProps & { numeric?: boolean }) {
  const field = member(node, name);
  const check = form.feedback(node, name);
  return <label className="edit-field">
    {label}
    <input {...check.props} aria-label={label} inputMode={numeric ? 'numeric' : undefined}
      value={numeric ? raw(form.source, field) : readString(form.source, field)}
      onChange={(event) => form.write(node, name, numeric ? event.currentTarget.value : JSON.stringify(event.currentTarget.value), { track: numeric === true })} />
    {check.message}
  </label>;
}

function JsonField({ form, node, name, label }: FieldProps) {
  const value = raw(form.source, member(node, name));
  const check = form.feedback(node, name);
  return <label className="edit-field">
    {label}
    <textarea {...check.props} aria-label={label} rows={Math.min(8, Math.max(2, value.split('\n').length))}
      spellCheck={false} value={value}
      onChange={(event) => form.write(node, name, event.currentTarget.value, { track: true })} />
    {check.message}
  </label>;
}

function BodyFields({ form, node }: { form: Form; node: DraftObject }) {
  const selected = member(node, 'bodyTemplate') !== undefined ? 'bodyTemplate'
    : member(node, 'body') !== undefined ? 'body' : '';
  return <>
    <label className="edit-field">{editText.bodyMode}
      <select aria-label={editText.bodyMode} value={selected} onChange={(event) => {
        const trigger = event.currentTarget;
        const next = trigger.value;
        const current = raw(form.source, member(node, selected));
        if (next === '') {
          form.confirm(editText.removeBody, () => form.write(node, selected, undefined), trigger);
          return;
        }
        const tree = scanValue(current);
        const literal = readString(current, member(tree, 'kind')) === 'literal' ? member(tree, 'value') : undefined;
        if (next === 'body' && selected === 'bodyTemplate'
          && (literal === undefined || tree?.kind !== 'object' || tree.members.length !== 2)) {
          form.confirm(editText.replaceBodyTemplate, () => form.write(node, next, 'null', { from: selected }), trigger);
          return;
        }
        const value = next === 'body' ? literal === undefined ? 'null' : raw(current, literal)
          : `{"kind":"literal","value":${selected === '' ? 'null' : current}}`;
        form.write(node, next, value, { from: selected, track: next === 'bodyTemplate' && selected !== '' && tree === undefined });
      }}>
        <option value="">{editText.absent}</option><option value="body">{editText.literal}</option>
        <option value="bodyTemplate">{editText.template}</option>
      </select>
    </label>
    {selected !== '' && <JsonField key={selected} form={form} node={node} name={selected}
      label={selected === 'body' ? editText.body : editText.bodyTemplate} />}
    <JsonField form={form} node={node} name="headers" label={editText.headers} />
    <JsonField form={form} node={node} name="headerTemplates" label={editText.headerTemplates} />
  </>;
}

function RuleFields({ form, rule }: { form: Form; rule: DraftObject }) {
  const match = member(rule, 'match');
  const response = member(rule, 'response');
  const sequence = member(rule, 'sequence');
  const enabled = form.feedback(rule, 'enabled');
  return <>
    <fieldset tabIndex={-1} data-draft-pointer={childPointer(rule.pointer, 'match')}><legend>{editText.match}</legend>
      <label className="edit-check"><input {...enabled.props} aria-label={editText.enabled} type="checkbox" checked={raw(form.source, member(rule, 'enabled')) !== 'false'}
        onChange={(event) => form.write(rule, 'enabled', String(event.currentTarget.checked))} />{editText.enabled}{enabled.message}</label>
      <TextField form={form} node={rule} name="priority" label={editText.priority} numeric />
      {match?.kind === 'object' && <>
        <TextField form={form} node={match} name="method" label={editText.method} />
        <TextField form={form} node={match} name="path" label={editText.path} />
        <JsonField form={form} node={match} name="headers" label={editText.headerPredicates} />
        <JsonField form={form} node={match} name="query" label={editText.queryPredicates} />
        <JsonField form={form} node={match} name="body" label={editText.bodyPredicates} />
        <JsonField form={form} node={match} name="state" label={editText.statePredicates} />
      </>}
    </fieldset>
    <fieldset tabIndex={-1} data-draft-pointer={childPointer(rule.pointer, 'response')}><legend>{editText.response}</legend>
      <label className="edit-field">{editText.responseMode}
        <select aria-label={editText.responseMode} value={sequence === undefined ? 'response' : 'sequence'} onChange={(event) => {
          const trigger = event.currentTarget;
          const sequenceText = raw(form.source, sequence);
          const choices = member(scanValue(sequenceText), 'responses');
          const first = choices?.kind === 'array' ? choices.items[0] : undefined;
          if (trigger.value === 'response') {
            form.confirm(first === undefined ? editText.replaceInvalidSequence : editText.replaceSequence, () => form.write(rule, 'response', first === undefined ? '{"status":200}' : raw(sequenceText, first), { from: 'sequence' }), trigger);
          }
          else {
            const item = response === undefined ? '{"status":200}' : raw(form.source, response);
            form.write(rule, 'sequence', `{"policy":"repeatLast","responses":[${item}]}`, { from: 'response', track: scanValue(item) === undefined });
          }
        }}>
          <option value="response">{editText.fixed}</option><option value="sequence">{editText.sequence}</option>
        </select>
      </label>
      {response?.kind === 'object' && <>
        <TextField form={form} node={response} name="status" label={editText.status} numeric />
        <TextField form={form} node={response} name="delayMs" label={editText.delay} numeric />
        <BodyFields form={form} node={response} />
      </>}
      {sequence !== undefined && <JsonField form={form} node={rule} name="sequence" label={editText.sequenceJson} />}
    </fieldset>
    <fieldset><legend>{editText.effects}</legend>
      <JsonField form={form} node={rule} name="effects" label={editText.effectsJson} />
    </fieldset>
  </>;
}

function StepFields({ form, step, services }: { form: Form; step: DraftObject; services: readonly ServiceSummary[] }) {
  const request = member(step, 'request');
  const check = request?.kind === 'object' ? form.feedback(request, 'serviceId') : undefined;
  return <>
    {request?.kind === 'object' && <fieldset tabIndex={-1} data-draft-pointer={request.pointer}><legend>{editText.request}</legend>
      <label className="edit-field">{editText.service}
        <select {...check?.props} aria-label={editText.service} value={readString(form.source, member(request, 'serviceId'))}
          onChange={(event) => form.write(request, 'serviceId', JSON.stringify(event.currentTarget.value))}>
          {services.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
        {check?.message}
      </label>
      <TextField form={form} node={request} name="method" label={editText.method} />
      <TextField form={form} node={request} name="timeoutMs" label={editText.timeout} numeric />
      <label className="edit-field">{editText.targetMode}
        <select aria-label={editText.targetMode} value={member(request, 'targetTemplate') === undefined ? 'path' : 'targetTemplate'}
          onChange={(event) => {
            const trigger = event.currentTarget;
            if (trigger.value === 'path') form.confirm(editText.replaceTargetTemplate, () => form.write(request, 'path', '"/"', { from: 'targetTemplate' }), trigger);
            else form.confirm(editText.replaceTargetPath, () => form.write(request, 'targetTemplate', '{"segments":[]}', { from: 'path' }), trigger);
          }}>
          <option value="path">{editText.literal}</option><option value="targetTemplate">{editText.template}</option>
        </select>
      </label>
      {member(request, 'targetTemplate') === undefined ? <TextField form={form} node={request} name="path" label={editText.path} />
        : <JsonField form={form} node={request} name="targetTemplate" label={editText.targetTemplate} />}
      <BodyFields form={form} node={request} />
    </fieldset>}
    <JsonField form={form} node={step} name="assertions" label={editText.assertions} />
    <JsonField form={form} node={step} name="captures" label={editText.captures} />
  </>;
}

export function DefinitionFields({ draft, change, confirm, services, isService, diagnostics, focusRequest, focusRaw, selected, setSelected }: {
  draft: DraftSource;
  change: (source: DraftSource) => void;
  confirm: Confirm;
  services: readonly ServiceSummary[];
  isService: boolean;
  diagnostics: readonly ControlDiagnostic[];
  focusRequest: { readonly item: ControlDiagnostic } | undefined;
  focusRaw: (item: ControlDiagnostic) => void;
  selected: string;
  setSelected: (id: string) => void;
}) {
  const { text: source, fieldRanges } = draft;
  const root = useMemo(() => scanDraft(source, fieldRanges), [source, fieldRanges]);
  const prefix = useId();
  const fields = useRef<HTMLDivElement>(null);
  const focused = useRef<typeof focusRequest>(undefined);
  const [announcement, setAnnouncement] = useState('');
  const selector = useRef<HTMLSelectElement>(null);
  const listen = member(root, 'listen');
  const collection = isService ? 'rules' : 'steps';
  const children = member(root, collection);
  const items = children?.kind === 'array' ? children.items : [];
  const id = (item: DraftNode) => readString(source, member(item, 'id'));
  const index = Math.max(0, items.findIndex((item) => id(item) === selected));
  const child = items[index];
  useLayoutEffect(() => {
    if (focusRequest === undefined || focused.current === focusRequest) return;
    const { item } = focusRequest;
    if (item.location?.kind === 'field' && fields.current !== null) {
      const { pointer } = item.location;
      const [, group, position] = pointer.split('/');
      const requested = group === collection && position !== undefined && /^(?:0|[1-9][0-9]*)$/u.test(position)
        ? items[Number(position)] : undefined;
      if (requested !== undefined && child !== requested && id(requested) !== id(child ?? requested)) {
        setSelected(id(requested));
        return;
      }
      let destination: HTMLElement | undefined;
      for (const element of fields.current.querySelectorAll<HTMLElement>('[data-draft-pointer]')) {
        const path = element.dataset.draftPointer;
        if (path !== undefined && (pointer === path || pointer.startsWith(path + '/'))
          && (destination?.dataset.draftPointer?.length ?? -1) < path.length) destination = element;
      }
      if (destination !== undefined) { focused.current = focusRequest; destination.focus(); return; }
    }
    focused.current = focusRequest;
    focusRaw(item);
    // The selection change above mounts the requested rule or step before focus moves.
  }, [focusRequest, index]);
  if (root === undefined) return <p className="muted">{editText.invalidForm}</p>;
  const form: Form = {
    source,
    confirm,
    write: (node, name, value, options) => change(writeMember(draft, node, name, value, options)),
    feedback: (node, name) => feedback(childPointer(node.pointer, name), prefix, diagnostics),
  };
  function move(offset: -1 | 1) {
    if (children?.kind !== 'array' || child === undefined) return;
    setSelected(id(child));
    change(moveElement(draft, children, index, offset));
    setAnnouncement(`${editText.moved} ${String(index + offset + 1)}.`);
    selector.current?.focus();
  }
  return <div ref={fields} className="edit-stack">
    <TextField form={form} node={root} name="name" label={editText.name} />
    {isService && <>
      {listen?.kind === 'object' && <TextField form={form} node={listen} name="port" label={editText.port} numeric />}
      <JsonField form={form} node={root} name="initialState" label={editText.initialState} />
    </>}
    {child?.kind === 'object' && <>
      <div className="edit-actions">
        <label className="edit-field">{isService ? editText.selectedRule : editText.selectedStep}
          <select aria-label={isService ? editText.selectedRule : editText.selectedStep}
            data-draft-pointer={'/' + collection} ref={selector} value={id(child)} onChange={(event) => setSelected(event.currentTarget.value)}>
            {items.map((item, position) => <option key={`${id(item)}-${String(position)}`} value={id(item)}>{id(item)}</option>)}
          </select>
        </label>
        <button type="button" className="button" disabled={index === 0} onClick={() => move(-1)}>{editText.up}</button>
        <button type="button" className="button" disabled={index === items.length - 1} onClick={() => move(1)}>{editText.down}</button>
      </div>
      <div aria-live="polite" className="muted">{announcement}</div>
      {isService ? <RuleFields key={id(child)} form={form} rule={child} />
        : <StepFields key={id(child)} form={form} step={child} services={services} />}
    </>}
  </div>;
}
