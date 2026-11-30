const path = require('path');
// Root .env first (shared secrets like ADMIN_*), then api-server/.env overrides for local API
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });
require('dotenv').config({ path: path.resolve(__dirname, '.env'), override: true });
const express = require('express');
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const crypto = require('crypto');
const PDFDocument = require('pdfkit');
const nodemailer = require('nodemailer');
const { Resend } = require('resend');

const app = express();
const port = process.env.API_PORT || 8000;

// Database connection
const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: process.env.DB_PORT || 5432,
  database: process.env.DB_NAME || 'vevago_local',
  user: process.env.DB_USER || 'vevago_local',
  password: process.env.DB_PASSWORD || 'password123',
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
});

// Middleware
app.use(cors({
  origin: process.env.NODE_ENV === 'production'
    ? process.env.ALLOWED_ORIGINS?.split(',') || []
    : ['http://localhost:3000', 'http://localhost:3002'], // Allow Next.js dev and new frontend
  credentials: true
}));

// Stripe webhook needs the raw Buffer before express.json() consumes the body
app.use('/api/stripe/webhook', express.raw({ type: 'application/json' }));
// Resend inbound email webhook is Svix-signed over the raw body.
app.use('/api/inbound/resend', express.raw({ type: '*/*', limit: '5mb' }));

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

const { demoRequestContext, ensureDemoSchema, outboundBlockReason } = require('./utils/demoGuard');
app.use(demoRequestContext);

const { multiUserWorkspaceGate } = require('./middleware/multiUserWorkspaceGate');
const { ensureSchedulingSchema } = require('./services/routePlanner/ensureSchedulingSchema');
app.use(multiUserWorkspaceGate);

const { activityTracker } = require('./middleware/activityTracker');
const { ensureActivityEventsSchema } = require('./utils/activityEvents');
app.use(activityTracker);

// Static serving for user-uploaded company assets (logos). Stored on local
// disk under api-server/uploads/ — easy to migrate to S3 later by swapping
// this and the multer storage in routes/companies.js.
const uploadsDir = path.resolve(__dirname, 'uploads');
const fs = require('fs');
try { fs.mkdirSync(uploadsDir, { recursive: true }); } catch (_) { /* exists */ }
app.use('/uploads', express.static(uploadsDir, {
  maxAge: '7d',
  setHeaders: (res) => {
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  },
}));

// Email configuration (copied from main server)
const emailTransporter = (() => {
  const resendApiKey = process.env.RESEND_API_KEY;

  if (resendApiKey) {
    console.log('✅ Using Resend for email delivery');
    return new Resend(resendApiKey);
  }

  const host = process.env.EMAIL_HOST;
  const port = process.env.EMAIL_PORT ? parseInt(process.env.EMAIL_PORT, 10) : undefined;
  const user = process.env.EMAIL_USER;
  const pass = process.env.EMAIL_PASS;

  if (host && user && pass) {
    console.log('📧 Using SMTP for email delivery');
    return nodemailer.createTransporter({
      host,
      port: port || 587,
      secure: (port || 587) === 465,
      auth: { user, pass }
    });
  }

  console.log('⚠️ No email provider configured. Using JSON transport (emails will not be delivered).');
  console.log('   Set RESEND_API_KEY for production email delivery.');
  return nodemailer.createTransport({ jsonTransport: true });
})();

// Unified email sending function
async function sendEmail(options) {
  const { to, from, subject, text, html, attachments } = options;
  if (await outboundBlockReason({ companyId: options.companyId, emails: [to] })) {
    return { blocked: true, id: 'demo-blocked' };
  }

  try {
    if (emailTransporter.constructor.name === 'Resend') {
      // Resend API
      const result = await emailTransporter.emails.send({
        from: from || process.env.FROM_EMAIL || 'noreply@yourapp.com',
        to,
        subject,
        text,
        html,
        attachments: attachments?.map(att => ({
          filename: att.filename,
          content: att.content,
          type: att.type,
          disposition: att.disposition || 'attachment'
        }))
      });
      console.log('📧 Email sent via Resend:', result.data?.id);
      return result;
    } else {
      // Nodemailer (SMTP or JSON)
      const mailOptions = {
        from: from || process.env.FROM_EMAIL || 'noreply@yourapp.com',
        to,
        subject,
        text,
        html,
        attachments
      };

      const info = await emailTransporter.sendMail(mailOptions);
      console.log('📧 Email sent via SMTP:', info.messageId);
      return info;
    }
  } catch (error) {
    console.error('❌ Email sending failed:', error);
    throw error;
  }
}

// Authentication middleware
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Access token required' });
  }

  jwt.verify(token, process.env.JWT_SECRET || 'your-secret-key', (err, user) => {
    if (err) {
      return res.status(403).json({ error: 'Invalid or expired token' });
    }
    req.user = user;
    next();
  });
}

// Admin middleware
function requireAdmin(req, res, next) {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
}

// Import route modules
const authRoutes = require('./routes/auth');
const companyRoutes = require('./routes/companies');
const leadRoutes = require('./routes/leads');
const leadFormRoutes = require('./routes/lead-form');
const publicLeadFormRoutes = require('./routes/public-lead-forms');
const userRoutes = require('./routes/users');
const serviceRoutes = require('./routes/services');
const jobRoutes = require('./routes/jobs');
const clientRoutes = require('./routes/clients');
const invoiceRoutes = require('./routes/invoices');
const subscriptionRoutes = require('./routes/subscriptions');
const integrationRoutes = require('./routes/integrations');
const futureRoutes = require('./routes/future');
const workHoursRoutes = require('./routes/work-hours');
const adminRoutes = require('./routes/admin');
const companyUsersRoutes = require('./routes/company-users');
const emailTemplateRoutes = require('./routes/email-templates');
const videoGuideRoutes = require('./routes/video-guides');
const dailyRoutesRoutes = require('./routes/daily-routes');
const roundTemplateRoutes = require('./routes/round-templates');
const roundsRoutes = require('./routes/rounds');
const routePlannerRoutes = require('./routes/route-planner');
const mapToolRoutes = require('./routes/map');
const offerRoutes = require('./routes/offers');
const { publicRouter: publicOfferRoutes } = offerRoutes;
const guestRouteRoutes = require('./routes/guest-route');
const employeeLeaveRoutes = require('./routes/employee-leave');
const appointmentRoutes = require('./routes/appointments');
const companyDefaultsRoutes = require('./routes/company-defaults');
const invitationRoutes = require('./routes/invitations');
const publicInvoiceRoutes = require('./routes/public-invoices');
const stripeRoutes = require('./routes/stripe');
const { initStripeSchema } = stripeRoutes;
const { runAutomatedEmailTick } = require('./utils/automatedEmails');
const { backfillJobAutoTitles } = require('./utils/jobAutoTitle');
const { ensureSnapshotColumns } = require('./utils/invoiceSnapshot');
const { ensureWorkHoursSchema } = require('./utils/workHoursSchema');
const { ensureCompanyOnboardingSchema } = require('./utils/companyOnboardingSchema');
const {
  ensureSecureNotesSchema,
  ensureSecureNotesMultiNoteSupport,
} = require('./utils/secureNotesSchema');
const { assertMasterKeyConfigured } = require('./utils/secureNotes');
const { migrateLegacyJobNotes } = require('./utils/jobEncryptedNotes');

// Mount routes
app.use('/api/auth', authRoutes);
app.use('/api/companies', companyRoutes);
app.use('/api/leads', leadRoutes);
app.use('/api/lead-form', leadFormRoutes);
app.use('/api/public', publicLeadFormRoutes);
app.use('/api/public/invoices', publicInvoiceRoutes);
// Admin routes must be mounted BEFORE /api/admin/users so that
// GET /api/admin/users hits the admin list endpoint, not the company-users route.
app.use('/api/admin/insights', require('./routes/admin-insights'));
app.use('/api/admin/guides', require('./routes/admin-guides'));
app.use('/api/admin', adminRoutes);
app.use('/api/events', require('./routes/events'));
app.use('/api/users', companyUsersRoutes); // Company users
app.use('/api/user', companyUsersRoutes); // User profile (PUT /api/user/profile)
app.use('/api/services', serviceRoutes);
app.use('/api/item-groups', require('./routes/item-groups'));
app.use('/api/jobs', jobRoutes);
app.use('/api/clients', clientRoutes);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/subscriptions', subscriptionRoutes);
app.use('/api/integrations', integrationRoutes);
app.use('/api/work-hours', workHoursRoutes);
app.use('/api/email-templates', emailTemplateRoutes);
app.use('/api/video-guides', videoGuideRoutes);
app.use('/api/guides', require('./routes/guides'));
app.use('/api/insights', require('./routes/insights'));
app.use('/api/demo', require('./routes/demo'));
app.use('/api/daily-routes', dailyRoutesRoutes);
app.use('/api/rounds', roundsRoutes);
app.use('/api/round-templates', roundTemplateRoutes);
app.use('/api/route-planner', routePlannerRoutes);
app.use('/api/map', mapToolRoutes);
app.use('/api/offers', offerRoutes);
app.use('/api/public/offers', publicOfferRoutes);
app.use('/api/conversations', require('./routes/conversations'));
app.use('/api/public/conversations', require('./routes/conversations').publicRouter);
app.use('/api/inbound', require('./routes/conversations').inboundRouter);
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/guest-route', guestRouteRoutes);
app.use('/api/employee-leave', employeeLeaveRoutes);
app.use('/api/appointments', appointmentRoutes);
app.use('/api/company-defaults', companyDefaultsRoutes);
app.use('/api/invitations', invitationRoutes);
app.use('/api/stripe', stripeRoutes);
app.use('/api', futureRoutes); // Future endpoints (maps, notifications, etc.)

// Health check endpoint — includes deploy SHA so we can verify live releases.
app.get('/api/health', (req, res) => {
  let deploy = null;
  try {
    const fs = require('fs');
    const path = require('path');
    const deployPath = path.join(__dirname, '..', 'DEPLOY_SHA.json');
    if (fs.existsSync(deployPath)) {
      deploy = JSON.parse(fs.readFileSync(deployPath, 'utf8'));
    }
  } catch {
    /* ignore */
  }
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    version: '1.0.0',
    deploy,
  });
});

// Root endpoint
app.get('/', (req, res) => {
  res.json({
    name: 'PathPilo API',
    version: '1.0.0',
    description: 'API for PathPilo job management platform',
    endpoints: {
      auth: '/api/auth',
      companies: '/api/companies',
      leads: '/api/leads',
      users: '/api/admin/users',
      services: '/api/services',
      jobs: '/api/jobs',
      clients: '/api/clients',
      subscriptions: '/api/subscriptions',
      health: '/api/health'
    }
  });
});

// Global error handler
app.use((error, req, res, next) => {
  console.error('Unhandled error:', error);
  res.status(500).json({
    error: 'Internal server error',
    message: process.env.NODE_ENV === 'development' ? error.message : undefined
  });
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully');
  pool.end(() => {
    console.log('Database pool closed');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  console.log('SIGINT received, shutting down gracefully');
  pool.end(() => {
    console.log('Database pool closed');
    process.exit(0);
  });
});

// Start server: create secure-notes tables before accepting traffic. Schema
// does not need SECURE_NOTES_MASTER_KEY; validate the key after so a missing
// key never skips migrations (otherwise reads hit "relation does not exist").
(async () => {
  try {
    await ensureSecureNotesSchema(pool);
    await ensureSecureNotesMultiNoteSupport(pool);
    console.log('✅ Secure notes schema ready');
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    console.error('[secureNotesSchema] migration failed:', msg);
  }

  try {
    assertMasterKeyConfigured();
    await migrateLegacyJobNotes(pool);
  } catch (err) {
    console.error('[secureNotes] FATAL (encrypt/decrypt will fail):', err.message || err);
  }

  // The email/SMS ticks filter on companies.is_demo, so it must exist first.
  try {
    await ensureDemoSchema(pool);
  } catch (err) {
    console.error('[demoSchema] migration failed:', err.message || err);
  }

  app.listen(port, () => {
    console.log(`🚀 PathPilo API Server running on port ${port}`);
    console.log(`📊 Health check: http://localhost:${port}/api/health`);
    console.log(`📚 API documentation: http://localhost:${port}/`);
    runAutomatedEmailTick(pool);
    setInterval(() => {
      runAutomatedEmailTick(pool);
    }, 60 * 1000);

    ensureActivityEventsSchema().catch((e) =>
      console.warn('[activityEvents] schema init failed:', e.message || e)
    );

    // One-shot backfill: rewrite any historical jobs whose title is empty so
    // the UI no longer shows "Untitled job". Deferred a few seconds so it
    // doesn't compete with startup traffic. Idempotent — safe to re-run on
    // every boot.
    setTimeout(() => {
      backfillJobAutoTitles(pool).catch((e) =>
        console.warn('[jobAutoTitle] backfill failed:', e.message || e)
      );
    }, 5000);

    // Add invoice snapshot + company contact columns idempotently. Single call
    // populates: companies.email/phone/website/logo_url, clients.ean_number,
    // services.bookkeeping_account, invoices.from_*/bill_to_*/tax_label/etc.
    ensureSnapshotColumns(pool).catch((e) =>
      console.warn('[invoiceSnapshot] migration failed:', e.message || e)
    );

    // Work hours + appointments schema: mode-aware work hours, company default
    // template, unified employee_appointments table (replacing employee_leave)
    // + one-shot legacy data migration.
    ensureWorkHoursSchema(pool).catch((e) =>
      console.warn('[workHoursSchema] migration failed:', e.message || e)
    );

    // Stripe billing columns on companies table (stripe_customer_id etc.)
    initStripeSchema(pool).catch((e) =>
      console.warn('[stripeSchema] migration failed:', e.message || e)
    );

    ensureSchedulingSchema().catch((e) =>
      console.warn('[routePlanner] scheduling schema migration failed:', e.message || e)
    );

    require('./utils/pipelineSchema').ensurePipelineSchema(pool).catch((e) =>
      console.warn('[pipelineSchema] migration failed:', e.message || e)
    );

    // Company onboarding answers (industry, usage goals) + dashboard checklist flag.
    ensureCompanyOnboardingSchema(pool).catch((e) =>
      console.warn('[companyOnboardingSchema] migration failed:', e.message || e)
    );

    // Admin-managed in-app guides + per-user progress. Seeds the starter
    // guides on a database that has none.
    require('./services/guidesSchema').ensureGuidesSchema(pool).catch((e) =>
      console.warn('[guidesSchema] migration failed:', e.message || e)
    );

    require('./services/demo/demoCleanup').startDemoCleanup();
  });
})();

// Export for testing
module.exports = app;
