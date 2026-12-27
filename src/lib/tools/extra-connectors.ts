import { Type } from '@google/genai';
import { z } from 'zod';
import { abortableFetch } from '../security/abort.ts';
import type { AgentTool, ToolExecutionContext, ToolExecutionResult } from './index.ts';
// Type-only import: runtime values stay in index.ts to avoid a cycle.

function missingGoogle(service: string): ToolExecutionResult {
  return {
    ok: false,
    error: `${service} is not connected. Please authorize Google Workspace in Connections.`,
    auditSummary: `${service} request failed (missing token)`
  };
}

function missingToken(service: string): ToolExecutionResult {
  return {
    ok: false,
    error: `${service} is not connected. Add an access token in Connections.`,
    auditSummary: `${service} request failed (missing token)`
  };
}

async function googleJson(
  token: string,
  url: string,
  init?: RequestInit,
  signal?: AbortSignal
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const res = await abortableFetch(
    url,
    {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(init?.headers || {})
      }
    },
    signal
  );
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, status: res.status, data };
}

async function bearerJson(
  token: string,
  url: string,
  init?: RequestInit,
  signal?: AbortSignal
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const res = await abortableFetch(
    url,
    {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(init?.headers || {})
      }
    },
    signal
  );
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

function tokenFor(ctx: ToolExecutionContext, provider: 'github' | 'notion' | 'slack' | 'outlook'): string {
  return ctx.connectorTokens?.[provider]?.trim() || '';
}

export const EXTRA_CONNECTOR_TOOLS: AgentTool[] = [
  {
    name: 'drive_read_file',
    connector: 'drive',
    description: 'Reads text content from a Google Drive file by fileId.',
    risk: 'read',
    requiredScopes: ['https://www.googleapis.com/auth/drive.readonly'],
    zodSchema: z.object({ fileId: z.string().min(5).max(160) }),
    declaration: {
      name: 'drive_read_file',
      description: 'Read text from a Drive file. Google Docs are exported as plain text.',
      parameters: {
        type: Type.OBJECT,
        properties: { fileId: { type: Type.STRING, description: 'Drive file id from drive_search_files.' } },
        required: ['fileId']
      }
    },
    summarizeArgs: (args) => `fileId=${String(args.fileId || '').slice(0, 24)}`,
    execute: async (args, ctx) => {
      if (!ctx.googleAccessToken) return missingGoogle('Google Drive');
      const fileId = encodeURIComponent(String(args.fileId));
      const meta = await googleJson(
        ctx.googleAccessToken,
        `https://www.googleapis.com/drive/v3/files/${fileId}?fields=id,name,mimeType,webViewLink`
      );
      if (!meta.ok) {
        return { ok: false, error: `Drive metadata HTTP ${meta.status}.`, auditSummary: 'Drive read failed' };
      }
      const mimeType = String(meta.data.mimeType || '');
      const exportUrl = mimeType.includes('google-apps')
        ? `https://www.googleapis.com/drive/v3/files/${fileId}/export?mimeType=text/plain`
        : `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`;
      const contentRes = await abortableFetch(
        exportUrl,
        {
          headers: { Authorization: `Bearer ${ctx.googleAccessToken}` }
        },
        ctx.abortSignal
      );
      const text = (await contentRes.text()).slice(0, 8000);
      return {
        ok: contentRes.ok,
        data: {
          id: meta.data.id,
          name: meta.data.name,
          mimeType,
          webViewLink: meta.data.webViewLink,
          text
        },
        error: contentRes.ok ? undefined : `Drive content HTTP ${contentRes.status}.`,
        auditSummary: `Read Drive file ${String(meta.data.name || args.fileId).slice(0, 40)}`,
        sensitiveDataRead: true
      };
    }
  },
  {
    name: 'docs_append_document',
    connector: 'docs',
    description: 'Appends text to an existing Google Doc. Write action requiring confirmation.',
    risk: 'write',
    requiredScopes: ['https://www.googleapis.com/auth/documents'],
    zodSchema: z.object({
      documentId: z.string().min(5).max(160),
      text: z.string().min(1).max(6000)
    }),
    declaration: {
      name: 'docs_append_document',
      description: 'Append text to a Google Doc. Pauses for user confirmation.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          documentId: { type: Type.STRING, description: 'Google Docs documentId.' },
          text: { type: Type.STRING, description: 'Text to append.' }
        },
        required: ['documentId', 'text']
      }
    },
    summarizeArgs: (args) => `documentId=${String(args.documentId || '').slice(0, 24)}`,
    execute: async (args, ctx) => {
      if (!ctx.googleAccessToken) return missingGoogle('Google Docs');
      const documentId = String(args.documentId);
      const current = await googleJson(
        ctx.googleAccessToken,
        `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}`
      );
      if (!current.ok) {
        return { ok: false, error: `Docs read HTTP ${current.status}.`, auditSummary: 'Docs append failed' };
      }
      const body = current.data.body as { content?: Array<{ endIndex?: number }> } | undefined;
      const endIndex = Math.max(1, (body?.content?.at(-1)?.endIndex || 2) - 1);
      const updated = await googleJson(
        ctx.googleAccessToken,
        `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}:batchUpdate`,
        {
          method: 'POST',
          body: JSON.stringify({
            requests: [{ insertText: { location: { index: endIndex }, text: String(args.text) } }]
          })
        }
      );
      return {
        ok: updated.ok,
        data: { documentId, appended: updated.ok },
        error: updated.ok ? undefined : `Docs append HTTP ${updated.status}.`,
        auditSummary: `Appended text to Google Doc ${documentId.slice(0, 16)}`
      };
    }
  },
  {
    name: 'calendar_freebusy',
    connector: 'calendar',
    description: 'Checks busy windows on the primary calendar.',
    risk: 'read',
    requiredScopes: ['https://www.googleapis.com/auth/calendar.events'],
    zodSchema: z.object({
      timeMin: z.string().min(10).max(64),
      timeMax: z.string().min(10).max(64)
    }),
    declaration: {
      name: 'calendar_freebusy',
      description: 'Check busy periods on the primary Google Calendar.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          timeMin: { type: Type.STRING, description: 'ISO start time.' },
          timeMax: { type: Type.STRING, description: 'ISO end time.' }
        },
        required: ['timeMin', 'timeMax']
      }
    },
    summarizeArgs: (args) => `timeMin=${String(args.timeMin || '')}`,
    execute: async (args, ctx) => {
      if (!ctx.googleAccessToken) return missingGoogle('Google Calendar');
      const result = await googleJson(ctx.googleAccessToken, 'https://www.googleapis.com/calendar/v3/freeBusy', {
        method: 'POST',
        body: JSON.stringify({
          timeMin: args.timeMin,
          timeMax: args.timeMax,
          items: [{ id: 'primary' }]
        })
      });
      return {
        ok: result.ok,
        data: result.data,
        error: result.ok ? undefined : `Calendar freebusy HTTP ${result.status}.`,
        auditSummary: 'Checked Calendar free/busy',
        sensitiveDataRead: true
      };
    }
  },
  {
    name: 'calendar_update_event',
    connector: 'calendar',
    description: 'Updates an existing primary calendar event. Write action requiring confirmation.',
    risk: 'write',
    requiredScopes: ['https://www.googleapis.com/auth/calendar.events'],
    zodSchema: z.object({
      eventId: z.string().min(3).max(160),
      summary: z.string().min(1).max(240).optional(),
      startIso: z.string().min(10).max(64).optional(),
      endIso: z.string().min(10).max(64).optional(),
      description: z.string().max(2000).optional()
    }),
    declaration: {
      name: 'calendar_update_event',
      description: 'Update a primary Calendar event. Pauses for user confirmation.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          eventId: { type: Type.STRING, description: 'Calendar event id.' },
          summary: { type: Type.STRING, description: 'Optional new title.' },
          startIso: { type: Type.STRING, description: 'Optional new start ISO time.' },
          endIso: { type: Type.STRING, description: 'Optional new end ISO time.' },
          description: { type: Type.STRING, description: 'Optional new description.' }
        },
        required: ['eventId']
      }
    },
    summarizeArgs: (args) => `eventId=${String(args.eventId || '')}`,
    execute: async (args, ctx) => {
      if (!ctx.googleAccessToken) return missingGoogle('Google Calendar');
      const patch: Record<string, unknown> = {};
      if (args.summary) patch.summary = args.summary;
      if (args.description) patch.description = args.description;
      if (args.startIso) patch.start = { dateTime: args.startIso };
      if (args.endIso) patch.end = { dateTime: args.endIso };
      const result = await googleJson(
        ctx.googleAccessToken,
        `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(String(args.eventId))}`,
        { method: 'PATCH', body: JSON.stringify(patch) }
      );
      return {
        ok: result.ok,
        data: result.data,
        error: result.ok ? undefined : `Calendar update HTTP ${result.status}.`,
        auditSummary: `Updated Calendar event ${String(args.eventId)}`
      };
    }
  },
  {
    name: 'calendar_cancel_event',
    connector: 'calendar',
    description: 'Cancels a primary calendar event. Destructive action requiring confirmation.',
    risk: 'destructive',
    requiredScopes: ['https://www.googleapis.com/auth/calendar.events'],
    zodSchema: z.object({ eventId: z.string().min(3).max(160) }),
    declaration: {
      name: 'calendar_cancel_event',
      description: 'Cancel a primary Calendar event. Pauses for user confirmation.',
      parameters: {
        type: Type.OBJECT,
        properties: { eventId: { type: Type.STRING, description: 'Calendar event id.' } },
        required: ['eventId']
      }
    },
    summarizeArgs: (args) => `eventId=${String(args.eventId || '')}`,
    execute: async (args, ctx) => {
      if (!ctx.googleAccessToken) return missingGoogle('Google Calendar');
      const res = await abortableFetch(
        `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(String(args.eventId))}`,
        { method: 'DELETE', headers: { Authorization: `Bearer ${ctx.googleAccessToken}` } },
        ctx.abortSignal
      );
      return {
        ok: res.ok || res.status === 204,
        data: { eventId: args.eventId, cancelled: res.ok || res.status === 204 },
        error: res.ok || res.status === 204 ? undefined : `Calendar cancel HTTP ${res.status}.`,
        auditSummary: `Cancelled Calendar event ${String(args.eventId)}`
      };
    }
  },
  {
    name: 'tasks_complete_item',
    connector: 'tasks',
    description: 'Marks a Google Task as completed. Write action requiring confirmation.',
    risk: 'write',
    requiredScopes: ['https://www.googleapis.com/auth/tasks'],
    zodSchema: z.object({ taskId: z.string().min(2).max(160) }),
    declaration: {
      name: 'tasks_complete_item',
      description: 'Mark a Google Task completed. Pauses for user confirmation.',
      parameters: {
        type: Type.OBJECT,
        properties: { taskId: { type: Type.STRING, description: 'Task id from tasks_list_items.' } },
        required: ['taskId']
      }
    },
    summarizeArgs: (args) => `taskId=${String(args.taskId || '')}`,
    execute: async (args, ctx) => {
      if (!ctx.googleAccessToken) return missingGoogle('Google Tasks');
      const result = await googleJson(
        ctx.googleAccessToken,
        `https://tasks.googleapis.com/tasks/v1/lists/@default/tasks/${encodeURIComponent(String(args.taskId))}`,
        { method: 'PATCH', body: JSON.stringify({ status: 'completed' }) }
      );
      return {
        ok: result.ok,
        data: result.data,
        error: result.ok ? undefined : `Tasks complete HTTP ${result.status}.`,
        auditSummary: `Completed Google Task ${String(args.taskId)}`
      };
    }
  },
  {
    name: 'tasks_update_item',
    connector: 'tasks',
    description: 'Updates a Google Task title, notes, or due date. Write action requiring confirmation.',
    risk: 'write',
    requiredScopes: ['https://www.googleapis.com/auth/tasks'],
    zodSchema: z.object({
      taskId: z.string().min(2).max(160),
      title: z.string().min(1).max(240).optional(),
      notes: z.string().max(2000).optional(),
      dueIso: z.string().min(10).max(64).optional()
    }),
    declaration: {
      name: 'tasks_update_item',
      description: 'Update a Google Task. Pauses for user confirmation.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          taskId: { type: Type.STRING, description: 'Task id.' },
          title: { type: Type.STRING, description: 'Optional new title.' },
          notes: { type: Type.STRING, description: 'Optional notes.' },
          dueIso: { type: Type.STRING, description: 'Optional due date ISO timestamp.' }
        },
        required: ['taskId']
      }
    },
    summarizeArgs: (args) => `taskId=${String(args.taskId || '')}`,
    execute: async (args, ctx) => {
      if (!ctx.googleAccessToken) return missingGoogle('Google Tasks');
      const patch: Record<string, unknown> = {};
      if (args.title) patch.title = args.title;
      if (args.notes) patch.notes = args.notes;
      if (args.dueIso) patch.due = args.dueIso;
      const result = await googleJson(
        ctx.googleAccessToken,
        `https://tasks.googleapis.com/tasks/v1/lists/@default/tasks/${encodeURIComponent(String(args.taskId))}`,
        { method: 'PATCH', body: JSON.stringify(patch) }
      );
      return {
        ok: result.ok,
        data: result.data,
        error: result.ok ? undefined : `Tasks update HTTP ${result.status}.`,
        auditSummary: `Updated Google Task ${String(args.taskId)}`
      };
    }
  },
  {
    name: 'gmail_create_reply_draft',
    connector: 'gmail',
    description: 'Creates a Gmail reply draft. Write action requiring confirmation.',
    risk: 'write',
    requiredScopes: ['https://www.googleapis.com/auth/gmail.compose'],
    zodSchema: z.object({
      threadId: z.string().min(3).max(160),
      to: z.string().email().max(254),
      subject: z.string().min(1).max(300),
      body: z.string().min(1).max(6000)
    }),
    declaration: {
      name: 'gmail_create_reply_draft',
      description: 'Create a Gmail reply draft in an existing thread. Pauses for user confirmation.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          threadId: { type: Type.STRING, description: 'Gmail thread id.' },
          to: { type: Type.STRING, description: 'Recipient email.' },
          subject: { type: Type.STRING, description: 'Reply subject.' },
          body: { type: Type.STRING, description: 'Reply body.' }
        },
        required: ['threadId', 'to', 'subject', 'body']
      }
    },
    summarizeArgs: (args) => `to=${String(args.to || '')}`,
    execute: async (args, ctx) => {
      if (!ctx.googleAccessToken) return missingGoogle('Gmail');
      const raw = Buffer.from(
        `To: ${String(args.to)}\r\nSubject: ${String(args.subject)}\r\n\r\n${String(args.body)}`
      )
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/g, '');
      const result = await googleJson(ctx.googleAccessToken, 'https://gmail.googleapis.com/gmail/v1/users/me/drafts', {
        method: 'POST',
        body: JSON.stringify({ message: { raw, threadId: args.threadId } })
      });
      return {
        ok: result.ok,
        data: result.data,
        error: result.ok ? undefined : `Gmail reply draft HTTP ${result.status}.`,
        auditSummary: `Created Gmail reply draft to ${String(args.to)}`
      };
    }
  },
  {
    name: 'gmail_archive_message',
    connector: 'gmail',
    description: 'Archives a Gmail message by removing it from the inbox. Write action requiring confirmation.',
    risk: 'write',
    requiredScopes: ['https://www.googleapis.com/auth/gmail.modify'],
    zodSchema: z.object({ messageId: z.string().min(3).max(160) }),
    declaration: {
      name: 'gmail_archive_message',
      description: 'Archive a Gmail message. Pauses for user confirmation.',
      parameters: {
        type: Type.OBJECT,
        properties: { messageId: { type: Type.STRING, description: 'Gmail message id.' } },
        required: ['messageId']
      }
    },
    summarizeArgs: (args) => `messageId=${String(args.messageId || '')}`,
    execute: async (args, ctx) => {
      if (!ctx.googleAccessToken) return missingGoogle('Gmail');
      const result = await googleJson(
        ctx.googleAccessToken,
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(String(args.messageId))}/modify`,
        { method: 'POST', body: JSON.stringify({ removeLabelIds: ['INBOX'] }) }
      );
      return {
        ok: result.ok,
        data: result.data,
        error: result.ok ? undefined : `Gmail archive HTTP ${result.status}.`,
        auditSummary: `Archived Gmail message ${String(args.messageId)}`
      };
    }
  },
  {
    name: 'gmail_label_message',
    connector: 'gmail',
    description: 'Adds a label to a Gmail message. Write action requiring confirmation.',
    risk: 'write',
    requiredScopes: ['https://www.googleapis.com/auth/gmail.modify'],
    zodSchema: z.object({
      messageId: z.string().min(3).max(160),
      labelId: z.string().min(1).max(80)
    }),
    declaration: {
      name: 'gmail_label_message',
      description: 'Add a Gmail label to a message. Pauses for user confirmation.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          messageId: { type: Type.STRING, description: 'Gmail message id.' },
          labelId: { type: Type.STRING, description: 'Label id such as STARRED or a custom label id.' }
        },
        required: ['messageId', 'labelId']
      }
    },
    summarizeArgs: (args) => `labelId=${String(args.labelId || '')}`,
    execute: async (args, ctx) => {
      if (!ctx.googleAccessToken) return missingGoogle('Gmail');
      const result = await googleJson(
        ctx.googleAccessToken,
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(String(args.messageId))}/modify`,
        { method: 'POST', body: JSON.stringify({ addLabelIds: [String(args.labelId)] }) }
      );
      return {
        ok: result.ok,
        data: result.data,
        error: result.ok ? undefined : `Gmail label HTTP ${result.status}.`,
        auditSummary: `Labeled Gmail message ${String(args.messageId)}`
      };
    }
  },
  {
    name: 'sheets_read_range',
    connector: 'sheets',
    description: 'Reads a Google Sheets range.',
    risk: 'read',
    requiredScopes: ['https://www.googleapis.com/auth/spreadsheets'],
    zodSchema: z.object({
      spreadsheetId: z.string().min(5).max(160),
      range: z.string().min(1).max(80)
    }),
    declaration: {
      name: 'sheets_read_range',
      description: 'Read values from a Google Sheets range such as Sheet1!A1:D20.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          spreadsheetId: { type: Type.STRING, description: 'Spreadsheet id.' },
          range: { type: Type.STRING, description: 'A1 range.' }
        },
        required: ['spreadsheetId', 'range']
      }
    },
    summarizeArgs: (args) => `range=${String(args.range || '')}`,
    execute: async (args, ctx) => {
      if (!ctx.googleAccessToken) return missingGoogle('Google Sheets');
      const result = await googleJson(
        ctx.googleAccessToken,
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(String(args.spreadsheetId))}/values/${encodeURIComponent(String(args.range))}`
      );
      return {
        ok: result.ok,
        data: result.data,
        error: result.ok ? undefined : `Sheets read HTTP ${result.status}.`,
        auditSummary: `Read Sheets range ${String(args.range)}`,
        sensitiveDataRead: true
      };
    }
  },
  {
    name: 'sheets_update_range',
    connector: 'sheets',
    description: 'Updates a Google Sheets range. Write action requiring confirmation.',
    risk: 'write',
    requiredScopes: ['https://www.googleapis.com/auth/spreadsheets'],
    zodSchema: z.object({
      spreadsheetId: z.string().min(5).max(160),
      range: z.string().min(1).max(80),
      values: z.array(z.array(z.string().max(500))).min(1).max(50)
    }),
    declaration: {
      name: 'sheets_update_range',
      description: 'Update a Google Sheets range. Pauses for user confirmation.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          spreadsheetId: { type: Type.STRING, description: 'Spreadsheet id.' },
          range: { type: Type.STRING, description: 'A1 range.' },
          values: { type: Type.ARRAY, description: '2D array of cell values.', items: { type: Type.ARRAY, items: { type: Type.STRING } } }
        },
        required: ['spreadsheetId', 'range', 'values']
      }
    },
    summarizeArgs: (args) => `range=${String(args.range || '')}`,
    execute: async (args, ctx) => {
      if (!ctx.googleAccessToken) return missingGoogle('Google Sheets');
      const result = await googleJson(
        ctx.googleAccessToken,
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(String(args.spreadsheetId))}/values/${encodeURIComponent(String(args.range))}?valueInputOption=USER_ENTERED`,
        { method: 'PUT', body: JSON.stringify({ values: args.values }) }
      );
      return {
        ok: result.ok,
        data: result.data,
        error: result.ok ? undefined : `Sheets update HTTP ${result.status}.`,
        auditSummary: `Updated Sheets range ${String(args.range)}`
      };
    }
  },
  {
    name: 'keep_list_notes',
    connector: 'keep',
    description: 'Lists Google Keep notes.',
    risk: 'read',
    requiredScopes: ['https://www.googleapis.com/auth/keep'],
    zodSchema: z.object({ pageSize: z.number().int().min(1).max(20).optional() }),
    declaration: {
      name: 'keep_list_notes',
      description: 'List Google Keep notes.',
      parameters: {
        type: Type.OBJECT,
        properties: { pageSize: { type: Type.NUMBER, description: 'Maximum notes to return.' } }
      }
    },
    summarizeArgs: (args) => `pageSize=${Number(args.pageSize || 10)}`,
    execute: async (args, ctx) => {
      if (!ctx.googleAccessToken) return missingGoogle('Google Keep');
      const pageSize = Math.min(20, Math.max(1, Number(args.pageSize || 10)));
      const result = await googleJson(
        ctx.googleAccessToken,
        `https://keep.googleapis.com/v1/notes?pageSize=${pageSize}`
      );
      return {
        ok: result.ok,
        data: result.data,
        error: result.ok ? undefined : `Keep list HTTP ${result.status}.`,
        auditSummary: 'Listed Google Keep notes',
        sensitiveDataRead: true
      };
    }
  },
  {
    name: 'keep_create_note',
    connector: 'keep',
    description: 'Creates a Google Keep note. Write action requiring confirmation.',
    risk: 'write',
    requiredScopes: ['https://www.googleapis.com/auth/keep'],
    zodSchema: z.object({
      title: z.string().min(1).max(200),
      text: z.string().min(1).max(4000)
    }),
    declaration: {
      name: 'keep_create_note',
      description: 'Create a Google Keep note. Pauses for user confirmation.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING, description: 'Note title.' },
          text: { type: Type.STRING, description: 'Note body.' }
        },
        required: ['title', 'text']
      }
    },
    summarizeArgs: (args) => `title=${String(args.title || '').slice(0, 40)}`,
    execute: async (args, ctx) => {
      if (!ctx.googleAccessToken) return missingGoogle('Google Keep');
      const result = await googleJson(ctx.googleAccessToken, 'https://keep.googleapis.com/v1/notes', {
        method: 'POST',
        body: JSON.stringify({
          title: args.title,
          body: { text: { text: args.text } }
        })
      });
      return {
        ok: result.ok,
        data: result.data,
        error: result.ok ? undefined : `Keep create HTTP ${result.status}.`,
        auditSummary: `Created Keep note ${String(args.title).slice(0, 40)}`
      };
    }
  },
  {
    name: 'contacts_search',
    connector: 'contacts',
    description: 'Searches Google Contacts by name or email.',
    risk: 'read',
    requiredScopes: ['https://www.googleapis.com/auth/contacts.readonly'],
    zodSchema: z.object({ query: z.string().min(1).max(120) }),
    declaration: {
      name: 'contacts_search',
      description: 'Search Google Contacts.',
      parameters: {
        type: Type.OBJECT,
        properties: { query: { type: Type.STRING, description: 'Name or email query.' } },
        required: ['query']
      }
    },
    summarizeArgs: (args) => `query=${String(args.query || '').slice(0, 40)}`,
    execute: async (args, ctx) => {
      if (!ctx.googleAccessToken) return missingGoogle('Google Contacts');
      const params = new URLSearchParams({
        query: String(args.query),
        readMask: 'names,emailAddresses,phoneNumbers'
      });
      const result = await googleJson(
        ctx.googleAccessToken,
        `https://people.googleapis.com/v1/people:searchContacts?${params.toString()}`
      );
      return {
        ok: result.ok,
        data: result.data,
        error: result.ok ? undefined : `Contacts search HTTP ${result.status}.`,
        auditSummary: `Searched Google Contacts for ${String(args.query).slice(0, 40)}`,
        sensitiveDataRead: true
      };
    }
  },
  {
    name: 'youtube_search',
    connector: 'youtube',
    description: 'Searches YouTube videos.',
    risk: 'read',
    requiredScopes: ['https://www.googleapis.com/auth/youtube.readonly'],
    zodSchema: z.object({
      query: z.string().min(1).max(160),
      maxResults: z.number().int().min(1).max(10).optional()
    }),
    declaration: {
      name: 'youtube_search',
      description: 'Search YouTube videos and return titles, channels, and links.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          query: { type: Type.STRING, description: 'Search query.' },
          maxResults: { type: Type.NUMBER, description: 'Maximum videos to return.' }
        },
        required: ['query']
      }
    },
    summarizeArgs: (args) => `query=${String(args.query || '').slice(0, 40)}`,
    execute: async (args, ctx) => {
      if (!ctx.googleAccessToken) return missingGoogle('YouTube');
      const params = new URLSearchParams({
        part: 'snippet',
        type: 'video',
        q: String(args.query),
        maxResults: String(Math.min(10, Math.max(1, Number(args.maxResults || 5))))
      });
      const result = await googleJson(
        ctx.googleAccessToken,
        `https://www.googleapis.com/youtube/v3/search?${params.toString()}`
      );
      return {
        ok: result.ok,
        data: result.data,
        error: result.ok ? undefined : `YouTube search HTTP ${result.status}.`,
        auditSummary: `Searched YouTube for ${String(args.query).slice(0, 40)}`
      };
    }
  },
  {
    name: 'github_search_repos',
    connector: 'github',
    description: 'Searches GitHub repositories.',
    risk: 'read',
    requiredScopes: ['repo'],
    zodSchema: z.object({ query: z.string().min(1).max(160) }),
    declaration: {
      name: 'github_search_repos',
      description: 'Search GitHub repositories.',
      parameters: {
        type: Type.OBJECT,
        properties: { query: { type: Type.STRING, description: 'GitHub search query.' } },
        required: ['query']
      }
    },
    summarizeArgs: (args) => `query=${String(args.query || '').slice(0, 40)}`,
    execute: async (args, ctx) => {
      const token = tokenFor(ctx, 'github');
      if (!token) return missingToken('GitHub');
      const result = await bearerJson(
        token,
        `https://api.github.com/search/repositories?q=${encodeURIComponent(String(args.query))}&per_page=10`,
        { headers: { 'User-Agent': 'Pryzmium' } }
      );
      return {
        ok: result.ok,
        data: result.data,
        error: result.ok ? undefined : `GitHub search HTTP ${result.status}.`,
        auditSummary: `Searched GitHub repos for ${String(args.query).slice(0, 40)}`
      };
    }
  },
  {
    name: 'github_list_issues',
    connector: 'github',
    description: 'Lists issues for a GitHub repository.',
    risk: 'read',
    requiredScopes: ['repo'],
    zodSchema: z.object({
      owner: z.string().min(1).max(80),
      repo: z.string().min(1).max(80)
    }),
    declaration: {
      name: 'github_list_issues',
      description: 'List open issues for a GitHub repository.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          owner: { type: Type.STRING, description: 'Repository owner.' },
          repo: { type: Type.STRING, description: 'Repository name.' }
        },
        required: ['owner', 'repo']
      }
    },
    summarizeArgs: (args) => `${String(args.owner || '')}/${String(args.repo || '')}`,
    execute: async (args, ctx) => {
      const token = tokenFor(ctx, 'github');
      if (!token) return missingToken('GitHub');
      const result = await bearerJson(
        token,
        `https://api.github.com/repos/${encodeURIComponent(String(args.owner))}/${encodeURIComponent(String(args.repo))}/issues?per_page=15`,
        { headers: { 'User-Agent': 'Pryzmium' } }
      );
      return {
        ok: result.ok,
        data: result.data,
        error: result.ok ? undefined : `GitHub issues HTTP ${result.status}.`,
        auditSummary: `Listed GitHub issues for ${String(args.owner)}/${String(args.repo)}`
      };
    }
  },
  {
    name: 'github_create_issue',
    connector: 'github',
    description: 'Creates a GitHub issue. Write action requiring confirmation.',
    risk: 'write',
    requiredScopes: ['repo'],
    zodSchema: z.object({
      owner: z.string().min(1).max(80),
      repo: z.string().min(1).max(80),
      title: z.string().min(1).max(200),
      body: z.string().max(6000).optional()
    }),
    declaration: {
      name: 'github_create_issue',
      description: 'Create a GitHub issue. Pauses for user confirmation.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          owner: { type: Type.STRING, description: 'Repository owner.' },
          repo: { type: Type.STRING, description: 'Repository name.' },
          title: { type: Type.STRING, description: 'Issue title.' },
          body: { type: Type.STRING, description: 'Issue body.' }
        },
        required: ['owner', 'repo', 'title']
      }
    },
    summarizeArgs: (args) => `title=${String(args.title || '').slice(0, 40)}`,
    execute: async (args, ctx) => {
      const token = tokenFor(ctx, 'github');
      if (!token) return missingToken('GitHub');
      const result = await bearerJson(
        token,
        `https://api.github.com/repos/${encodeURIComponent(String(args.owner))}/${encodeURIComponent(String(args.repo))}/issues`,
        {
          method: 'POST',
          headers: { 'User-Agent': 'Pryzmium' },
          body: JSON.stringify({ title: args.title, body: args.body || '' })
        }
      );
      return {
        ok: result.ok,
        data: result.data,
        error: result.ok ? undefined : `GitHub create issue HTTP ${result.status}.`,
        auditSummary: `Created GitHub issue ${String(args.title).slice(0, 40)}`
      };
    }
  },
  {
    name: 'notion_search',
    connector: 'notion',
    description: 'Searches Notion pages and databases.',
    risk: 'read',
    requiredScopes: ['read'],
    zodSchema: z.object({ query: z.string().min(1).max(160) }),
    declaration: {
      name: 'notion_search',
      description: 'Search Notion pages and databases.',
      parameters: {
        type: Type.OBJECT,
        properties: { query: { type: Type.STRING, description: 'Search query.' } },
        required: ['query']
      }
    },
    summarizeArgs: (args) => `query=${String(args.query || '').slice(0, 40)}`,
    execute: async (args, ctx) => {
      const token = tokenFor(ctx, 'notion');
      if (!token) return missingToken('Notion');
      const result = await bearerJson(token, 'https://api.notion.com/v1/search', {
        method: 'POST',
        headers: { 'Notion-Version': '2022-06-28' },
        body: JSON.stringify({ query: args.query, page_size: 10 })
      });
      return {
        ok: result.ok,
        data: result.data,
        error: result.ok ? undefined : `Notion search HTTP ${result.status}.`,
        auditSummary: `Searched Notion for ${String(args.query).slice(0, 40)}`,
        sensitiveDataRead: true
      };
    }
  },
  {
    name: 'notion_create_page',
    connector: 'notion',
    description: 'Creates a Notion page under a parent page. Write action requiring confirmation.',
    risk: 'write',
    requiredScopes: ['write'],
    zodSchema: z.object({
      parentPageId: z.string().min(8).max(80),
      title: z.string().min(1).max(200),
      content: z.string().max(4000).optional()
    }),
    declaration: {
      name: 'notion_create_page',
      description: 'Create a Notion page. Pauses for user confirmation.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          parentPageId: { type: Type.STRING, description: 'Parent page id.' },
          title: { type: Type.STRING, description: 'Page title.' },
          content: { type: Type.STRING, description: 'Optional page text.' }
        },
        required: ['parentPageId', 'title']
      }
    },
    summarizeArgs: (args) => `title=${String(args.title || '').slice(0, 40)}`,
    execute: async (args, ctx) => {
      const token = tokenFor(ctx, 'notion');
      if (!token) return missingToken('Notion');
      const result = await bearerJson(token, 'https://api.notion.com/v1/pages', {
        method: 'POST',
        headers: { 'Notion-Version': '2022-06-28' },
        body: JSON.stringify({
          parent: { page_id: args.parentPageId },
          properties: {
            title: { title: [{ text: { content: args.title } }] }
          },
          children: args.content
            ? [
                {
                  object: 'block',
                  type: 'paragraph',
                  paragraph: { rich_text: [{ type: 'text', text: { content: String(args.content) } }] }
                }
              ]
            : []
        })
      });
      return {
        ok: result.ok,
        data: result.data,
        error: result.ok ? undefined : `Notion create HTTP ${result.status}.`,
        auditSummary: `Created Notion page ${String(args.title).slice(0, 40)}`
      };
    }
  },
  {
    name: 'slack_list_channels',
    connector: 'slack',
    description: 'Lists Slack channels visible to the connected token.',
    risk: 'read',
    requiredScopes: ['channels:read'],
    zodSchema: z.object({}),
    declaration: {
      name: 'slack_list_channels',
      description: 'List Slack channels.',
      parameters: { type: Type.OBJECT, properties: {} }
    },
    summarizeArgs: () => 'list',
    execute: async (_args, ctx) => {
      const token = tokenFor(ctx, 'slack');
      if (!token) return missingToken('Slack');
      const result = await bearerJson(token, 'https://slack.com/api/conversations.list?limit=50');
      return {
        ok: result.ok,
        data: result.data,
        error: result.ok ? undefined : `Slack channels HTTP ${result.status}.`,
        auditSummary: 'Listed Slack channels',
        sensitiveDataRead: true
      };
    }
  },
  {
    name: 'slack_read_messages',
    connector: 'slack',
    description: 'Reads recent messages from a Slack channel.',
    risk: 'read',
    requiredScopes: ['channels:history'],
    zodSchema: z.object({ channelId: z.string().min(2).max(40) }),
    declaration: {
      name: 'slack_read_messages',
      description: 'Read recent Slack channel messages.',
      parameters: {
        type: Type.OBJECT,
        properties: { channelId: { type: Type.STRING, description: 'Slack channel id.' } },
        required: ['channelId']
      }
    },
    summarizeArgs: (args) => `channelId=${String(args.channelId || '')}`,
    execute: async (args, ctx) => {
      const token = tokenFor(ctx, 'slack');
      if (!token) return missingToken('Slack');
      const result = await bearerJson(
        token,
        `https://slack.com/api/conversations.history?channel=${encodeURIComponent(String(args.channelId))}&limit=20`
      );
      return {
        ok: result.ok,
        data: result.data,
        error: result.ok ? undefined : `Slack history HTTP ${result.status}.`,
        auditSummary: `Read Slack channel ${String(args.channelId)}`,
        sensitiveDataRead: true
      };
    }
  },
  {
    name: 'slack_post_message',
    connector: 'slack',
    description: 'Posts a Slack message. Destructive-style external write requiring confirmation.',
    risk: 'destructive',
    requiredScopes: ['chat:write'],
    zodSchema: z.object({
      channelId: z.string().min(2).max(40),
      text: z.string().min(1).max(3000)
    }),
    declaration: {
      name: 'slack_post_message',
      description: 'Post a Slack message. Pauses for user confirmation.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          channelId: { type: Type.STRING, description: 'Slack channel id.' },
          text: { type: Type.STRING, description: 'Message text.' }
        },
        required: ['channelId', 'text']
      }
    },
    summarizeArgs: (args) => `channelId=${String(args.channelId || '')}`,
    execute: async (args, ctx) => {
      const token = tokenFor(ctx, 'slack');
      if (!token) return missingToken('Slack');
      const result = await bearerJson(token, 'https://slack.com/api/chat.postMessage', {
        method: 'POST',
        body: JSON.stringify({ channel: args.channelId, text: args.text })
      });
      return {
        ok: result.ok,
        data: result.data,
        error: result.ok ? undefined : `Slack post HTTP ${result.status}.`,
        auditSummary: `Posted Slack message to ${String(args.channelId)}`
      };
    }
  },
  {
    name: 'outlook_search_mail',
    connector: 'outlook',
    description: 'Searches Outlook mail.',
    risk: 'read',
    requiredScopes: ['Mail.Read'],
    zodSchema: z.object({ query: z.string().min(1).max(160) }),
    declaration: {
      name: 'outlook_search_mail',
      description: 'Search Outlook mail.',
      parameters: {
        type: Type.OBJECT,
        properties: { query: { type: Type.STRING, description: 'Mail search query.' } },
        required: ['query']
      }
    },
    summarizeArgs: (args) => `query=${String(args.query || '').slice(0, 40)}`,
    execute: async (args, ctx) => {
      const token = tokenFor(ctx, 'outlook');
      if (!token) return missingToken('Outlook');
      const result = await bearerJson(
        token,
        `https://graph.microsoft.com/v1.0/me/messages?$search="${encodeURIComponent(String(args.query))}"&$top=10`
      );
      return {
        ok: result.ok,
        data: result.data,
        error: result.ok ? undefined : `Outlook search HTTP ${result.status}.`,
        auditSummary: `Searched Outlook mail for ${String(args.query).slice(0, 40)}`,
        sensitiveDataRead: true
      };
    }
  },
  {
    name: 'outlook_list_events',
    connector: 'outlook',
    description: 'Lists upcoming Outlook calendar events.',
    risk: 'read',
    requiredScopes: ['Calendars.Read'],
    zodSchema: z.object({}),
    declaration: {
      name: 'outlook_list_events',
      description: 'List upcoming Outlook calendar events.',
      parameters: { type: Type.OBJECT, properties: {} }
    },
    summarizeArgs: () => 'upcoming',
    execute: async (_args, ctx) => {
      const token = tokenFor(ctx, 'outlook');
      if (!token) return missingToken('Outlook');
      const result = await bearerJson(token, 'https://graph.microsoft.com/v1.0/me/events?$top=10');
      return {
        ok: result.ok,
        data: result.data,
        error: result.ok ? undefined : `Outlook events HTTP ${result.status}.`,
        auditSummary: 'Listed Outlook calendar events',
        sensitiveDataRead: true
      };
    }
  },
  {
    name: 'outlook_send_mail',
    connector: 'outlook',
    description: 'Sends an Outlook email. Destructive action requiring confirmation.',
    risk: 'destructive',
    requiredScopes: ['Mail.Send'],
    zodSchema: z.object({
      to: z.string().email().max(254),
      subject: z.string().min(1).max(300),
      body: z.string().min(1).max(6000)
    }),
    declaration: {
      name: 'outlook_send_mail',
      description: 'Send an Outlook email. Pauses for user confirmation.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          to: { type: Type.STRING, description: 'Recipient email.' },
          subject: { type: Type.STRING, description: 'Subject.' },
          body: { type: Type.STRING, description: 'Body text.' }
        },
        required: ['to', 'subject', 'body']
      }
    },
    summarizeArgs: (args) => `to=${String(args.to || '')}`,
    execute: async (args, ctx) => {
      const token = tokenFor(ctx, 'outlook');
      if (!token) return missingToken('Outlook');
      const result = await bearerJson(token, 'https://graph.microsoft.com/v1.0/me/sendMail', {
        method: 'POST',
        body: JSON.stringify({
          message: {
            subject: args.subject,
            body: { contentType: 'Text', content: args.body },
            toRecipients: [{ emailAddress: { address: args.to } }]
          }
        })
      });
      return {
        ok: result.ok || result.status === 202,
        data: { sent: result.ok || result.status === 202 },
        error: result.ok || result.status === 202 ? undefined : `Outlook send HTTP ${result.status}.`,
        auditSummary: `Sent Outlook mail to ${String(args.to)}`
      };
    }
  }
];
