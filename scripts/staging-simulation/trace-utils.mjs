import fs from 'node:fs';
import path from 'node:path';
import {
  PERSONA_IDS,
  STAGE_IDS,
  ROOT_DIR,
  SCREENSHOTS_DIR,
  STAGING_URL,
  TRACE_OUTPUT_PATH,
  assertStagingTargetUrl
} from './config.mjs';

export const VALID_OUTCOMES = new Set(['SUCESSO', 'ERRO', 'BLOQUEIO']);
export const VALID_SEVERITIES = new Set(['Crítico', 'Alto', 'Médio', 'Baixo']);

export class SimulationTracer {
  constructor({ stagingUrl = STAGING_URL, bundleHash = 'unknown' } = {}) {
    assertStagingTargetUrl(stagingUrl);
    this.trace = {
      stagingUrl,
      bundleHash,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      personas: [...PERSONA_IDS],
      stages: [...STAGE_IDS],
      steps: [],
      bugs: [],
      uxFrictions: [],
      cleanup: {
        deletedPatients: [],
        deletedAppointments: [],
        deletedProfessionals: [],
        restoredCloudStateKeys: [],
        reusedDeterministicUsers: [],
        errors: []
      }
    };

    this._activeHttpErrors = [];
    this._activeConsoleErrors = [];
    this._seenStepIds = new Set();
    this._seenBugIds = new Set();
    this._seenUxIds = new Set();

    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    fs.mkdirSync(path.dirname(TRACE_OUTPUT_PATH), { recursive: true });
  }

  setBundleHash(bundleHash) {
    if (bundleHash && typeof bundleHash === 'string') {
      this.trace.bundleHash = bundleHash.trim();
    }
  }

  attachPageListeners(page) {
    this.resetEventBuffers();

    const onConsole = (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (text && !this._activeConsoleErrors.includes(text)) {
          this._activeConsoleErrors.push(text);
        }
      }
    };

    const onPageError = (err) => {
      const text = err?.message || String(err);
      if (text && !this._activeConsoleErrors.includes(text)) {
        this._activeConsoleErrors.push(`pageerror: ${text}`);
      }
    };

    const onResponse = (response) => {
      try {
        const status = response.status();
        const url = response.url();
        if (status >= 400 && url.startsWith(STAGING_URL)) {
          const req = response.request();
          this._activeHttpErrors.push({
            url,
            status,
            method: req.method()
          });
        }
      } catch {
        // Ignore response inspection errors from closed targets
      }
    };

    page.on('console', onConsole);
    page.on('pageerror', onPageError);
    page.on('response', onResponse);

    return () => {
      page.off('console', onConsole);
      page.off('pageerror', onPageError);
      page.off('response', onResponse);
    };
  }

  resetEventBuffers() {
    this._activeHttpErrors = [];
    this._activeConsoleErrors = [];
  }

  consumeEvents() {
    const httpErrors = [...this._activeHttpErrors];
    const consoleErrors = [...this._activeConsoleErrors];
    this.resetEventBuffers();
    return { httpErrors, consoleErrors };
  }

  async recordStep({
    page,
    stepId,
    persona,
    stage,
    title,
    action,
    expected,
    observed,
    outcome,
    durationMs,
    screenshotName,
    extraHttpErrors = [],
    extraConsoleErrors = []
  }) {
    if (!PERSONA_IDS.includes(persona)) {
      throw new Error(`Persona inválida: ${persona}`);
    }
    if (!STAGE_IDS.includes(stage)) {
      throw new Error(`Etapa inválida: ${stage}`);
    }
    if (!VALID_OUTCOMES.has(outcome)) {
      throw new Error(`Outcome inválido: ${outcome}`);
    }
    if (this._seenStepIds.has(stepId)) {
      throw new Error(`stepId duplicado: ${stepId}`);
    }
    this._seenStepIds.add(stepId);

    const fileBase = screenshotName || `${stepId.replace(/[^a-zA-Z0-9_-]/g, '_')}.png`;
    const screenshotAbs = path.join(SCREENSHOTS_DIR, fileBase);
    const screenshotRel = path.relative(ROOT_DIR, screenshotAbs).replace(/\\/g, '/');

    await page.screenshot({ path: screenshotAbs, fullPage: false });

    const currentUrl = page.url() || STAGING_URL;
    assertStagingTargetUrl(currentUrl);

    const { httpErrors, consoleErrors } = this.consumeEvents();
    const mergedHttpErrors = [...httpErrors, ...extraHttpErrors];
    const mergedConsoleErrors = [...consoleErrors, ...extraConsoleErrors];

    const step = {
      stepId,
      persona,
      stage,
      title,
      action,
      expected,
      observed,
      outcome,
      durationMs: Math.max(0, Math.round(durationMs || 0)),
      url: currentUrl,
      httpErrors: mergedHttpErrors,
      consoleErrors: mergedConsoleErrors,
      screenshot: screenshotRel,
      timestamp: new Date().toISOString()
    };

    this.trace.steps.push(step);
    return step;
  }

  addBug({
    id,
    severity,
    persona,
    stage,
    title,
    stepsToReproduce,
    expected,
    observed,
    impact,
    rootCause,
    evidenceStepIds
  }) {
    if (!/^BUG-\d+$/.test(id)) {
      throw new Error(`ID de bug inválido: ${id}`);
    }
    if (this._seenBugIds.has(id)) {
      throw new Error(`ID de bug duplicado: ${id}`);
    }
    if (!VALID_SEVERITIES.has(severity)) {
      throw new Error(`Severidade inválida: ${severity}`);
    }
    if (!PERSONA_IDS.includes(persona) || !STAGE_IDS.includes(stage)) {
      throw new Error(`Persona/stage inválido em ${id}`);
    }
    if (!Array.isArray(evidenceStepIds) || evidenceStepIds.length === 0) {
      throw new Error(`${id} precisa de pelo menos um evidenceStepId`);
    }
    for (const sid of evidenceStepIds) {
      if (!this._seenStepIds.has(sid)) {
        throw new Error(`${id} referencia stepId inexistente: ${sid}`);
      }
    }

    this._seenBugIds.add(id);
    this.trace.bugs.push({
      id,
      severity,
      persona,
      stage,
      title,
      stepsToReproduce,
      expected,
      observed,
      impact,
      rootCause: rootCause || '',
      evidenceStepIds
    });
  }

  addUxFriction({ id, persona, stage, friction, proposal, justification, evidenceStepIds }) {
    if (!/^UX-\d+$/.test(id)) {
      throw new Error(`ID de UX inválido: ${id}`);
    }
    if (this._seenUxIds.has(id)) {
      throw new Error(`ID de UX duplicado: ${id}`);
    }
    if (!PERSONA_IDS.includes(persona) || !STAGE_IDS.includes(stage)) {
      throw new Error(`Persona/stage inválido em ${id}`);
    }
    if (!Array.isArray(evidenceStepIds) || evidenceStepIds.length === 0) {
      throw new Error(`${id} precisa de pelo menos um evidenceStepId`);
    }
    for (const sid of evidenceStepIds) {
      if (!this._seenStepIds.has(sid)) {
        throw new Error(`${id} referencia stepId inexistente: ${sid}`);
      }
    }

    this._seenUxIds.add(id);
    this.trace.uxFrictions.push({
      id,
      persona,
      stage,
      friction,
      proposal,
      justification,
      evidenceStepIds
    });
  }

  setCleanup(cleanupData) {
    this.trace.cleanup = {
      deletedPatients: cleanupData.deletedPatients || [],
      deletedAppointments: cleanupData.deletedAppointments || [],
      deletedProfessionals: cleanupData.deletedProfessionals || [],
      restoredCloudStateKeys: cleanupData.restoredCloudStateKeys || [],
      reusedDeterministicUsers: cleanupData.reusedDeterministicUsers || [],
      errors: cleanupData.errors || []
    };
  }

  writeTrace() {
    this.trace.finishedAt = new Date().toISOString();
    const tmpPath = `${TRACE_OUTPUT_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.trace, null, 2), 'utf-8');
    fs.renameSync(tmpPath, TRACE_OUTPUT_PATH);
    return TRACE_OUTPUT_PATH;
  }
}
