import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick } from '../stories/copy.js';
import { QrCode } from './QrCode.js';

const meta = { title: 'Composites/QrCode', component: QrCode } satisfies Meta<typeof QrCode>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: { label: 'QR code to add Nexus ERP to your authenticator app' },
  bn: { label: 'অথেনটিকেটর অ্যাপে Nexus ERP যোগ করার QR কোড' },
};

const URI =
  // nosemgrep: generic.secrets.security.detected-generic-secret.detected-generic-secret -- the public RFC 6238 example secret, test data only
  'otpauth://totp/Nexus%20ERP:salma%40demo.test?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Nexus+ERP&algorithm=SHA1&digits=6&period=30';

export const Default: Story = {
  args: { value: URI, label: '' },
  render: (args, { globals }) => <QrCode {...args} label={pick(globals, copy).label} />,
};

export const Small: Story = {
  args: { value: URI, label: '', size: 128 },
  render: (args, { globals }) => <QrCode {...args} label={pick(globals, copy).label} />,
};
