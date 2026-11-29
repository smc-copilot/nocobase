import type { ReactElement, ReactNode } from 'react';
import {
  flexRender,
  type ColumnDef,
  type HeaderGroup,
  type Row,
} from '@tanstack/react-table';
import { getCoreRowModel, useReactTable } from '@tanstack/react-table';

import { Button } from './ui/button.js';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from './ui/table.js';

export function ResourceTable<T>({
  rows,
  columns,
  empty,
}: {
  readonly rows: readonly T[];
  readonly columns: ReadonlyArray<ColumnDef<T, unknown>>;
  readonly empty: string;
}): ReactElement {
  // TanStack Table returns unstable function identities; the hook lint treats that as incompatible.
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: rows as T[],
    columns: columns as ColumnDef<T, unknown>[],
    getCoreRowModel: getCoreRowModel(),
  });
  return (
    <div className='rounded-xl border bg-card'>
      <Table>
        <TableHeader>
          {table.getHeaderGroups().map((group: HeaderGroup<T>) => (
            <TableRow key={group.id}>
              {group.headers.map((header) => (
                <TableHead key={header.id}>
                  {header.isPlaceholder
                    ? null
                    : flexRender(
                        header.column.columnDef.header,
                        header.getContext(),
                      )}
                </TableHead>
              ))}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {table.getRowModel().rows.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={columns.length}
                className='h-24 text-center text-muted-foreground'
              >
                {empty}
              </TableCell>
            </TableRow>
          ) : (
            table.getRowModel().rows.map((row: Row<T>) => (
              <TableRow key={row.id}>
                {row.getVisibleCells().map((cell) => (
                  <TableCell key={cell.id}>
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                ))}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}

export function Pager({
  page,
  pageSize,
  total,
  previousLabel,
  nextLabel,
  pageLabel,
  onPage,
}: {
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly previousLabel: string;
  readonly nextLabel: string;
  readonly pageLabel: string;
  readonly onPage: (page: number) => void;
}): ReactElement {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className='flex items-center justify-between gap-3 text-sm text-muted-foreground'>
      <span>{pageLabel}</span>
      <div className='flex gap-2'>
        <Button
          type='button'
          variant='outline'
          size='sm'
          disabled={page <= 1}
          onClick={() => {
            onPage(page - 1);
          }}
        >
          {previousLabel}
        </Button>
        <Button
          type='button'
          variant='outline'
          size='sm'
          disabled={page >= pages}
          onClick={() => {
            onPage(page + 1);
          }}
        >
          {nextLabel}
        </Button>
      </div>
    </div>
  );
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'The request failed.';
}

export function ErrorText({
  error,
}: {
  readonly error: unknown;
}): ReactElement | null {
  if (!error) return null;
  return <p className='text-sm text-destructive'>{errorMessage(error)}</p>;
}

export function LoadingText({
  children,
}: {
  readonly children: ReactNode;
}): ReactElement {
  return <p className='text-sm text-muted-foreground'>{children}</p>;
}
