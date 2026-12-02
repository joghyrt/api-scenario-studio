import { Ajv2020 } from 'ajv/dist/2020.js';
import common from '../../../schemas/v1/common.schema.json' with { type: 'json' };
import scenario from '../../../schemas/v1/scenario.schema.json' with { type: 'json' };
import service from '../../../schemas/v1/service.schema.json' with { type: 'json' };
import workspace from '../../../schemas/v1/workspace.schema.json' with { type: 'json' };
import { ValidationInternalError } from './internal-error.js';

function compileTrustedSchemas() {
  try {
    const ajv = new Ajv2020({
      strict: true,
      strictSchema: true,
      strictTypes: true,
      strictTuples: true,
      strictRequired: true,
      strictNumbers: true,
      validateSchema: true,
      validateFormats: false,
      allowUnionTypes: false,
      meta: true,
      ownProperties: true,
      allErrors: false,
      coerceTypes: false,
      useDefaults: false,
      removeAdditional: false,
      $data: false,
      verbose: false,
      messages: false,
      logger: false,
      discriminator: false,
      code: { es5: false, esm: false, source: false, lines: false, optimize: 1 },
    });
    ajv.addSchema([common, workspace, service, scenario]);
    // Compile the common root as well as every versioned definition.
    const getValidator = (id: string) => {
      const validator = ajv.getSchema<unknown>(id);
      if (validator === undefined || '$async' in validator) {
        throw new ValidationInternalError('initialization');
      }
      return validator;
    };
    getValidator(common.$id);
    return {
      workspace: getValidator(workspace.$id),
      service: getValidator(service.$id),
      scenario: getValidator(scenario.$id),
    };
  } catch {
    throw new ValidationInternalError('initialization');
  }
}

export const schemas = compileTrustedSchemas();
