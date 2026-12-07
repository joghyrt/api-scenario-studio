import { useMemo, useRef, useState } from 'react';
import type { ServiceSummary } from '@api-scenario-studio/control-server';
import { member, moveElement, raw, readString, scanDraft, writeMember } from './draft-source.js';
import type { DraftNode, DraftObject } from './draft-source.js';
import { editText } from './edit-text.js';

type Form = { source: string; change: (source: string) => void };
type FieldProps = { form: Form; node: DraftObject; name: string; label: string };

function TextField({ form, node, name, label, numeric }: FieldProps & { numeric?: boolean }) {
  const field = member(node, name);
  return <label className="edit-field">
    {label}
    <input inputMode={numeric ? 'numeric' : undefined}
      value={numeric ? raw(form.source, field) : readString(form.source, field)}
      onChange={(event) => form.change(writeMember(form.source, node, name, numeric ? event.currentTarget.value : JSON.stringify(event.currentTarget.value)))} />
  </label>;
}

function JsonField({ form, node, name, label }: FieldProps) {
  const value = raw(form.source, member(node, name));
  return <label className="edit-field">
    {label}
    <textarea key={value} rows={Math.min(8, Math.max(2, value.split('\n').length))}
      spellCheck={false} defaultValue={value}
      onBlur={(event) => {
        const draft = event.currentTarget.value;
        if (draft !== value) form.change(writeMember(form.source, node, name, draft === '' ? undefined : draft));
      }} />
  </label>;
}

function BodyFields({ form, node }: { form: Form; node: DraftObject }) {
  const selected = member(node, 'bodyTemplate') !== undefined ? 'bodyTemplate'
    : member(node, 'body') !== undefined ? 'body' : '';
  return <>
    <label className="edit-field">{editText.bodyMode}
      <select value={selected} onChange={(event) => {
        const next = event.currentTarget.value;
        if (next === '') form.change(writeMember(form.source, node, selected, undefined));
        else {
          const current = member(node, selected);
          const isLiteralNode = readString(form.source, member(current, 'kind')) === 'literal';
          const literal = isLiteralNode ? member(current, 'value') : undefined;
          const value = next === 'body'
            ? literal === undefined ? 'null' : raw(form.source, literal)
            : `{"kind":"literal","value":${current === undefined ? 'null' : raw(form.source, current)}}`;
          form.change(writeMember(form.source, node, next, value, selected));
        }
      }}>
        <option value="">{editText.absent}</option><option value="body">{editText.literal}</option>
        <option value="bodyTemplate">{editText.template}</option>
      </select>
    </label>
    {selected !== '' && <JsonField form={form} node={node} name={selected}
      label={selected === 'body' ? editText.body : editText.bodyTemplate} />}
    <JsonField form={form} node={node} name="headers" label={editText.headers} />
    <JsonField form={form} node={node} name="headerTemplates" label={editText.headerTemplates} />
  </>;
}

function RuleFields({ form, rule }: { form: Form; rule: DraftObject }) {
  const match = member(rule, 'match');
  const response = member(rule, 'response');
  const sequence = member(rule, 'sequence');
  return <>
    <fieldset><legend>{editText.match}</legend>
      <label className="edit-check"><input type="checkbox" checked={raw(form.source, member(rule, 'enabled')) !== 'false'}
        onChange={(event) => form.change(writeMember(form.source, rule, 'enabled', String(event.currentTarget.checked)))} />{editText.enabled}</label>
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
    <fieldset><legend>{editText.response}</legend>
      <label className="edit-field">{editText.responseMode}
        <select value={sequence === undefined ? 'response' : 'sequence'} onChange={(event) => {
          const choices = member(sequence, 'responses');
          const first = choices?.kind === 'array' ? choices.items[0] : undefined;
          if (event.currentTarget.value === 'response') {
            form.change(writeMember(form.source, rule, 'response', first === undefined ? '{"status":200}' : raw(form.source, first), 'sequence'));
          }
          else {
            const item = response === undefined ? '{"status":200}' : raw(form.source, response);
            form.change(writeMember(form.source, rule, 'sequence', `{"policy":"repeatLast","responses":[${item}]}`, 'response'));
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
  return <>
    {request?.kind === 'object' && <fieldset><legend>{editText.request}</legend>
      <label className="edit-field">{editText.service}
        <select value={readString(form.source, member(request, 'serviceId'))}
          onChange={(event) => form.change(writeMember(form.source, request, 'serviceId', JSON.stringify(event.currentTarget.value)))}>
          {services.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <TextField form={form} node={request} name="method" label={editText.method} />
      <TextField form={form} node={request} name="timeoutMs" label={editText.timeout} numeric />
      <label className="edit-field">{editText.targetMode}
        <select value={member(request, 'targetTemplate') === undefined ? 'path' : 'targetTemplate'}
          onChange={(event) => form.change(event.currentTarget.value === 'path'
            ? writeMember(form.source, request, 'path', '"/"', 'targetTemplate')
            : writeMember(form.source, request, 'targetTemplate', '{"segments":[]}', 'path'))}>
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

export function DefinitionFields({ source, change, services, isService }: Form & {
  services: readonly ServiceSummary[];
  isService: boolean;
}) {
  const root = useMemo(() => scanDraft(source), [source]);
  const [selected, setSelected] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const selector = useRef<HTMLSelectElement>(null);
  if (root === undefined) return <p className="muted">{editText.invalidForm}</p>;
  const form = { source, change };
  const listen = member(root, 'listen');
  const children = member(root, isService ? 'rules' : 'steps');
  const items = children?.kind === 'array' ? children.items : [];
  const id = (item: DraftNode) => readString(source, member(item, 'id'));
  const index = Math.max(0, items.findIndex((item) => id(item) === selected));
  const child = items[index];
  function move(offset: -1 | 1) {
    if (children?.kind !== 'array' || child === undefined) return;
    setSelected(id(child));
    change(moveElement(source, children, index, offset));
    setAnnouncement(`${editText.moved} ${String(index + offset + 1)}.`);
    selector.current?.focus();
  }
  return <>
    <TextField form={form} node={root} name="name" label={editText.name} />
    {isService && <>
      {listen?.kind === 'object' && <TextField form={form} node={listen} name="port" label={editText.port} numeric />}
      <JsonField form={form} node={root} name="initialState" label={editText.initialState} />
    </>}
    {child?.kind === 'object' && <>
      <div className="edit-actions">
        <label className="edit-field">{isService ? editText.selectedRule : editText.selectedStep}
          <select aria-label={isService ? editText.selectedRule : editText.selectedStep}
            ref={selector} value={id(child)} onChange={(event) => setSelected(event.currentTarget.value)}>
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
  </>;
}
