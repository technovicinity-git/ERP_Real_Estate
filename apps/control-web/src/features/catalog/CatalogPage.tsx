'use client';
// Module catalog (04 §1, P3-02): the tree from the release's manifests with the vendor's monthly
// price and "on sale" per module/feature. Holders of cp.catalog.write edit them row by row.
import type { CatalogNodeShape } from '@nexus/control-contracts';
import { resolveText } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import {
  Badge,
  Button,
  Checkbox,
  Input,
  PageHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from '@nexus/ui';
import { useState } from 'react';

import { useVendorPermissions } from '../auth/hooks';
import { ErrorAlert, QueryBlock } from '../console/common';
import { useCatalog, useSetCatalogPrice } from '../console/hooks';

const MONEY = /^\d{1,16}(\.\d{1,2})?$/;

export function CatalogPage() {
  const { t } = useI18n();
  const catalog = useCatalog();
  const can = useVendorPermissions();
  const rows: { node: CatalogNodeShape; depth: number }[] = [];
  const walk = (n: CatalogNodeShape, depth: number) => {
    rows.push({ node: n, depth });
    n.children.forEach((c) => walk(c, depth + 1));
  };
  catalog.data?.tree.forEach((n) => walk(n, 0));
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <PageHeader title={t('cp.catalog.title')} description={t('cp.catalog.description')} />
      <QueryBlock
        isPending={catalog.isPending}
        error={catalog.error}
        onRetry={() => void catalog.refetch()}
        rows={8}
      >
        <div className="relative overflow-x-auto rounded-card border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{t('cp.catalog.item')}</TableHead>
                <TableHead scope="col">{t('cp.catalog.price')}</TableHead>
                <TableHead scope="col">{t('cp.catalog.onSale')}</TableHead>
                <TableHead scope="col">
                  <span className="sr-only">{t('cp.actions')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(({ node, depth }) => (
                <PriceRow
                  key={node.key}
                  node={node}
                  depth={depth}
                  price={
                    catalog.data?.prices[node.key] ??
                    (node.priceMonthly !== null ? String(node.priceMonthly) : '')
                  }
                  active={!catalog.data?.inactive.includes(node.key)}
                  editable={can.has('cp.catalog.write')}
                />
              ))}
            </TableBody>
          </Table>
        </div>
      </QueryBlock>
    </div>
  );
}

function PriceRow({
  node,
  depth,
  price,
  active,
  editable,
}: {
  node: CatalogNodeShape;
  depth: number;
  price: string;
  active: boolean;
  editable: boolean;
}) {
  const { t, locale } = useI18n();
  const save = useSetCatalogPrice();
  const [value, setValue] = useState(price);
  const [onSale, setOnSale] = useState(active);
  const dirty = value !== price || onSale !== active;
  const valid = value === '' || MONEY.test(value.trim());
  const name = resolveText(node.label, locale);
  return (
    <TableRow>
      <TableCell style={{ paddingInlineStart: `${depth * 1.5 + 0.75}rem` }}>
        <span className={node.kind === 'module' ? 'font-semibold' : ''}>{name}</span>{' '}
        <span className="font-mono text-xs text-muted-foreground">{node.key}</span>
        {node.alwaysOn ? (
          <Badge variant="secondary" className="ms-2">
            {t('cp.tree.alwaysOn')}
          </Badge>
        ) : null}
      </TableCell>
      <TableCell>
        <Input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          inputMode="decimal"
          disabled={!editable}
          aria-label={t('cp.catalog.priceOf', { name })}
          aria-invalid={valid ? undefined : true}
          className="w-36"
        />
      </TableCell>
      <TableCell>
        <Checkbox
          checked={onSale}
          disabled={!editable || node.alwaysOn}
          onCheckedChange={(v) => setOnSale(v === true)}
          aria-label={t('cp.catalog.onSaleOf', { name })}
        />
      </TableCell>
      <TableCell className="text-end">
        {editable && dirty ? (
          <Button
            type="button"
            size="sm"
            disabled={!valid || save.isPending}
            onClick={() =>
              save.mutate(
                {
                  key: node.key,
                  priceMonthly: value.trim() === '' ? null : value.trim(),
                  active: onSale,
                },
                { onSuccess: () => toast.success(t('cp.saved')) },
              )
            }
          >
            {t('cp.save')}
          </Button>
        ) : null}
        {save.error ? <ErrorAlert error={save.error} /> : null}
      </TableCell>
    </TableRow>
  );
}
