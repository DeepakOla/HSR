import { describe, expect, it } from 'vitest';
import { getSidebarNavForRole } from '../src/lib/admin-workspaces';
import * as fs from 'node:fs/promises';

describe('⚡ HSR Management Portal Unified Theme & Responsive Navigation', () => {
  it('verifies AdminLayout implements Zen Dock sidebar with collapsible controls', async () => {
    const layout = await fs.readFile('src/layouts/AdminLayout.astro', 'utf-8');
    const workspaces = await fs.readFile('src/lib/admin-workspaces.ts', 'utf-8');
    const combined = `${layout}\n${workspaces}`;

    // Structural elements
    expect(layout).toContain('id="mgmt-sidebar"');
    expect(layout).toContain('id="mgmt-canvas"');
    expect(layout).toContain('id="sidebar-toggle-btn"');
    expect(layout).toContain('id="sidebar-backdrop"');

    // Navigation links via workspace config
    expect(combined).toContain('/admin/');
    expect(combined).toContain('/admin/reception/');
    expect(combined).toContain('/staff/testing/');
    expect(combined).toContain('/admin/cylinder-register/');
    expect(combined).toContain('/admin/records/');
    expect(combined).toContain('/admin/finance/');
    expect(combined).toContain('/admin/owner/');
    expect(combined).toContain('/admin/reminders/');
    expect(combined).toContain('/admin/bays-equipment/');
    expect(layout).toContain('/api/auth/logout/');

    // Dark mode and separated workspaces (no fake 300 BAR READY telemetry)
    expect(layout).toContain('toggleTheme');
    expect(layout).toContain('HSR Network');
    expect(layout).toContain('HSR Plant');
    expect(layout).not.toContain('300 BAR READY');
    expect(layout).not.toContain('Testing Station Lab');

    // Bundled CSS frontmatter imports
    expect(layout).toContain("import '../styles/design-tokens.css';");
    expect(layout).toContain("import '../styles/admin.css';");
  });

  it('verifies admin.css contains complete Precision Hydro Test design tokens', async () => {
    const css = await fs.readFile('src/styles/admin.css', 'utf-8');

    // Key layout classes
    expect(css).toContain('.admin-app');
    expect(css).toContain('.admin-heading');
    expect(css).toContain('.admin-card');
    expect(css).toContain('.admin-metrics');
    expect(css).toContain('.admin-metric-value');
    expect(css).toContain('.admin-button');
    expect(css).toContain('.admin-table');
    expect(css).toContain('.admin-table-wrap');
    expect(css).toContain('.admin-slot-list');
    expect(css).toContain('.admin-field');
    expect(css).toContain('.admin-input');
    expect(css).toContain('.admin-status');

    // Owner CMS & anchor classes
    expect(css).toContain('.owner-anchor-nav');
    expect(css).toContain('.owner-anchor-link');
    expect(css).toContain('.owner-section');
    expect(css).toContain('.owner-grid');
    expect(css).toContain('.owner-category');
    expect(css).toContain('.owner-tab');

    // Dark mode classes
    expect(css).toContain('html.dark');
  });

  it('verifies /admin/cylinder-register.astro exists and renders RegisterConsole', async () => {
    const page = await fs.readFile('src/pages/admin/cylinder-register.astro', 'utf-8');
    expect(page).toContain('RegisterConsole');
    expect(page).toContain('AdminLayout');
    expect(page).toContain('activeNav="register"');

    const reception = await fs.readFile('src/components/admin/ReceptionDashboard.tsx', 'utf-8');
    expect(page).toContain("plantOperationBlocked('hsr-primary'");
    expect(getSidebarNavForRole('plant', 'OWNER')).toContainEqual(expect.objectContaining({ href: '/admin/cylinder-register/' }));
    expect(getSidebarNavForRole('network', 'OWNER').map(item => item.href)).not.toContain('/admin/cylinder-register/');
    expect(reception).not.toContain('/admin/cylinder-register/');
    expect(reception).not.toContain('/api/admin/bookings/');
    expect(reception).toContain('/api/booking/reserve-slot/');
    expect(reception).toContain("bookingSource: 'FLEET_DESK'");
  });

  it('verifies OwnerSettings.tsx provides module anchor navigation and section anchors', async () => {
    const owner = await fs.readFile('src/components/admin/OwnerSettings.tsx', 'utf-8');
    expect(owner).toContain('owner-anchor-nav');
    expect(owner).toContain('id="profile"');
    expect(owner).toContain('id="commercials"');
    expect(owner).toContain('id="schedule"');
    expect(owner).toContain('id="cms-content"');
    expect(owner).toContain('id="retest-reminders"');
  });

  it('verifies StaffLayout delegates to AdminLayout for 100% unified management experience', async () => {
    const staffLayout = await fs.readFile('src/layouts/StaffLayout.astro', 'utf-8');
    expect(staffLayout).toContain('import AdminLayout from \'./AdminLayout.astro\';');
    expect(staffLayout).toContain('<AdminLayout');
  });

  it('verifies records.astro provides organized tab navigation and live search filter', async () => {
    const records = await fs.readFile('src/pages/admin/records.astro', 'utf-8');
    expect(records).toContain('switchTab');
    expect(records).toContain('filterRecordsTable');
    expect(records).toContain('records-search-input');
    expect(records).toContain('admin-table');
  });
});
