import { Router, type Request } from 'express';
import multer from 'multer';
import type { DbClient } from '../db/client.js';
import { validationError } from '../lib/errors.js';
import { getAuthUserId } from '../middleware/auth.js';
import {
  changeLeadStage,
  listLeadEvents,
  logLeadEvent,
} from '../services/leadEventService.js';
import { exportLeadsCsv, importLeadsCsv } from '../services/leadImportExportService.js';
import { createLead, getLeadById, listLeads, updateLead } from '../services/leadService.js';

function extractCsvContent(req: Request): string {
  if (req.file) {
    return req.file.buffer.toString('utf8');
  }
  if (typeof req.body === 'string') {
    return req.body;
  }
  if (
    typeof req.body === 'object' &&
    req.body !== null &&
    'csv' in req.body &&
    typeof (req.body as { csv?: unknown }).csv === 'string'
  ) {
    return (req.body as { csv: string }).csv;
  }
  throw validationError('CSV file or content is required');
}

export function createLeadsRouter(
  sql: DbClient,
  importMaxBytes: number = 2 * 1024 * 1024,
): Router {
  const router = Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: importMaxBytes,
    },
  });

  router.get('/', async (req, res) => {
    const userId = getAuthUserId(req);
    const result = await listLeads(sql, userId, req.query);
    res.status(200).json(result);
  });

  router.post('/', async (req, res) => {
    const userId = getAuthUserId(req);
    const lead = await createLead(sql, userId, req.body);
    res.status(201).json({ lead });
  });

  router.post('/import', upload.single('file'), async (req, res) => {
    const userId = getAuthUserId(req);
    const rawCsv = extractCsvContent(req);
    if (Buffer.byteLength(rawCsv, 'utf8') > importMaxBytes) {
      throw validationError('CSV payload exceeds maximum allowed size');
    }
    const report = await importLeadsCsv(sql, userId, rawCsv);
    res.status(200).json(report);
  });

  router.get('/export', async (req, res) => {
    const userId = getAuthUserId(req);
    const csv = await exportLeadsCsv(sql, userId, req.query);
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', 'attachment; filename="leads.csv"');
    res.status(200).send(csv);
  });

  router.get('/:id', async (req, res) => {
    const userId = getAuthUserId(req);
    const lead = await getLeadById(sql, userId, req.params.id);
    res.status(200).json({ lead });
  });

  router.patch('/:id', async (req, res) => {
    const userId = getAuthUserId(req);
    const lead = await updateLead(sql, userId, req.params.id, req.body);
    res.status(200).json({ lead });
  });

  router.post('/:id/stage', async (req, res) => {
    const userId = getAuthUserId(req);
    const result = await changeLeadStage(sql, userId, req.params.id, req.body);
    res.status(200).json(result);
  });

  router.post('/:id/events', async (req, res) => {
    const userId = getAuthUserId(req);
    const result = await logLeadEvent(sql, userId, req.params.id, req.body);
    res.status(201).json(result);
  });

  router.get('/:id/events', async (req, res) => {
    const userId = getAuthUserId(req);
    const events = await listLeadEvents(sql, userId, req.params.id);
    res.status(200).json({ events });
  });

  return router;
}
