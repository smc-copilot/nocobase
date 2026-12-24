import {
  ApiClientError,
  createUuid,
  useApiClient,
  useToaster,
} from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useEffect, useRef, useState, type ReactElement } from 'react';

import { Badge } from '#components/ui/badge';
import { Button } from '#components/ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#components/ui/table';
import { announceDataChange } from '#hooks/use-data-changes';
import type { WeKnoraGatewaySummary } from './gateway-identity.js';
import { memberUserPath } from './paths.js';

interface OwnKnowledgeBase {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly source: 'own';
  readonly writable: boolean;
}

interface KnowledgeBasesVerification {
  readonly status: 'PASSED' | 'PARTIAL' | 'FAILED';
  readonly stage: string;
  readonly protocolVersion?: string;
  readonly checkedAt: string;
  readonly durationMs: number;
}

interface KnowledgeBasesPayload {
  readonly requestId?: string;
  readonly code?: string;
  readonly complete?: boolean;
  readonly scope?: string;
  readonly bases?: readonly OwnKnowledgeBase[];
  readonly verification?: KnowledgeBasesVerification;
}

interface WeKnoraGatewayDialogProps {
  readonly open: boolean;
  readonly casdoorUserId: string;
  readonly displayName: string;
  readonly summary: WeKnoraGatewaySummary | undefined;
  readonly hasToken: boolean;
  readonly configured: boolean;
  readonly canExecute: boolean;
  readonly canPreview: boolean;
  readonly resourceFlagsReady: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

const ERROR_KEYS: Record<string, string> = {
  MCP_AUTH_REJECTED: 'settings.memberResourceGatewayMcpAuthFailed',
  MCP_ORIGIN_REJECTED: 'settings.memberResourceGatewayMcpOriginRejected',
  MCP_SESSION_INVALID: 'settings.memberResourceGatewayMcpSessionInvalid',
  MCP_ENDPOINT_NOT_FOUND: 'settings.memberResourceGatewayMcpEndpointMissing',
  MCP_ENDPOINT_INVALID: 'settings.memberResourceGatewayMcpEndpointMissing',
  MCP_TOOL_MISSING: 'settings.memberResourceGatewayMcpToolMissing',
  ACCESS_DENIED: 'settings.memberResourceGatewayMcpAccessDenied',
  UPSTREAM_DENIED: 'settings.memberResourceGatewayMcpAccessDenied',
  SPACE_MISMATCH: 'settings.memberResourceGatewayMcpScopeInvalid',
  MCP_SCOPE_INVALID: 'settings.memberResourceGatewayMcpScopeInvalid',
  MCP_RESPONSE_INVALID: 'settings.memberResourceGatewayMcpResponseInvalid',
  MCP_TIMEOUT: 'settings.memberResourceGatewayMcpTimeout',
  MCP_UPSTREAM_ERROR: 'settings.memberResourceGatewayMcpTimeout',
  MCP_PROTOCOL: 'settings.memberResourceGatewayMcpProtocol',
  MCP_TOOL_ERROR: 'settings.memberResourceGatewayMcpListFailed',
};

function isOwnBase(value: unknown): value is OwnKnowledgeBase {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.id === 'string' &&
    typeof row.name === 'string' &&
    typeof row.type === 'string' &&
    row.source === 'own' &&
    typeof row.writable === 'boolean'
  );
}

function readPayload(value: unknown): KnowledgeBasesPayload | null {
  if (!value || typeof value !== 'object') return null;
  const data = (value as { data?: unknown }).data;
  if (!data || typeof data !== 'object') return null;
  return data;
}

export function WeKnoraGatewayDialog(
  props: WeKnoraGatewayDialogProps,
): ReactElement | null {
  return props.open && props.casdoorUserId ? (
    <EmployeeWeKnoraGatewayDialog key={props.casdoorUserId} {...props} />
  ) : null;
}

function EmployeeWeKnoraGatewayDialog({
  open,
  casdoorUserId,
  displayName,
  summary,
  hasToken,
  configured,
  canExecute,
  canPreview,
  resourceFlagsReady,
  onOpenChange,
}: WeKnoraGatewayDialogProps): ReactElement {
  const { t } = useTranslation();
  const api = useApiClient();
  const toaster = useToaster();
  const [busy, setBusy] = useState<'ensure' | 'models' | ''>('');
  const [reading, setReading] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [bases, setBases] = useState<readonly OwnKnowledgeBase[] | null>(null);
  const [listError, setListError] = useState('');
  const [verification, setVerification] =
    useState<KnowledgeBasesVerification | null>(null);
  const [verifyCode, setVerifyCode] = useState('');
  const [verifyRequestId, setVerifyRequestId] = useState('');
  const controllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const autoListedRef = useRef(false);

  const readyToRead =
    canPreview &&
    resourceFlagsReady &&
    configured &&
    summary?.businessKeyStored === true &&
    summary.modelState === 'MODELS_READY';
  const showEnsure = resourceFlagsReady && summary?.businessKeyStored !== true;
  const retrieveKey = showEnsure && summary?.modelState === 'MODELS_READY';
  const listing = readyToRead && bases === null && listError === '';

  function abortReads(): void {
    controllerRef.current?.abort();
    controllerRef.current = null;
    requestSeqRef.current += 1;
  }

  async function readKnowledgeBases(verify: boolean): Promise<void> {
    if (!readyToRead || busy !== '' || reading || listing) return;
    abortReads();
    const controller = new AbortController();
    controllerRef.current = controller;
    const requestSeq = requestSeqRef.current;
    setReading(true);
    setVerifying(verify);
    if (verify) {
      setVerification(null);
      setVerifyCode('');
      setVerifyRequestId('');
    }
    try {
      const response = await api.request({
        path: memberUserPath(casdoorUserId, 'weknora/knowledgeBases'),
        ...(verify ? { query: { verify: '1' } } : {}),
        signal: controller.signal,
      });
      if (controller.signal.aborted || requestSeq !== requestSeqRef.current) {
        return;
      }
      const payload = readPayload(response);
      const rows = Array.isArray(payload?.bases)
        ? payload.bases.filter(isOwnBase)
        : [];
      const failed =
        !payload ||
        payload.verification?.status === 'FAILED' ||
        (payload.complete !== true && payload.code !== 'SCOPE_INCOMPLETE');
      if (failed) {
        setBases(null);
        setListError(
          t(
            ERROR_KEYS[payload?.code ?? ''] ??
              'settings.memberResourceGatewayMcpListFailed',
          ),
        );
        if (verify && payload?.verification) {
          setVerification(payload.verification);
          setVerifyCode(payload.code ?? '');
          setVerifyRequestId(payload.requestId ?? '');
        } else {
          setVerification(null);
          setVerifyCode('');
          setVerifyRequestId('');
        }
        return;
      }
      setBases(rows);
      setListError('');
      if (verify && payload.verification) {
        setVerification(payload.verification);
        setVerifyCode(payload.code ?? '');
        setVerifyRequestId(payload.requestId ?? '');
      } else if (!verify) {
        setVerification(null);
        setVerifyCode('');
        setVerifyRequestId('');
      }
    } catch (error) {
      if (controller.signal.aborted || requestSeq !== requestSeqRef.current) {
        return;
      }
      setBases(null);
      setVerification(null);
      setVerifyCode('');
      setVerifyRequestId('');
      setListError(
        error instanceof ApiClientError
          ? [error.reason, error.message].filter(Boolean).join(': ')
          : t('settings.memberResourceGatewayMcpListFailed'),
      );
    } finally {
      if (requestSeq === requestSeqRef.current) {
        setReading(false);
        setVerifying(false);
      }
    }
  }

  async function run(action: 'ensure' | 'models'): Promise<void> {
    if (!canExecute || !configured || busy) return;
    abortReads();
    autoListedRef.current = false;
    setReading(false);
    setVerifying(false);
    setBases(null);
    setListError('');
    setVerification(null);
    setVerifyCode('');
    setVerifyRequestId('');
    setBusy(action);
    try {
      await api.request({
        method: 'POST',
        path: memberUserPath(casdoorUserId, `weknora/${action}`),
        headers: { 'idempotency-key': createUuid() },
        json: {},
      });
      announceDataChange({ scopes: ['memberResources/users'] });
    } catch (error) {
      const detail =
        error instanceof ApiClientError
          ? [error.reason, error.message].filter(Boolean).join(': ')
          : error instanceof Error
            ? error.message
            : t('settings.memberResourceGatewayFailed');
      toaster.show({
        type: 'error',
        title: detail,
      });
    } finally {
      setBusy('');
    }
  }

  useEffect(() => {
    return () => {
      controllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!readyToRead || busy !== '' || autoListedRef.current) return;
    autoListedRef.current = true;
    const controller = new AbortController();
    controllerRef.current = controller;
    const requestSeq = requestSeqRef.current;
    void api
      .request({
        path: memberUserPath(casdoorUserId, 'weknora/knowledgeBases'),
        signal: controller.signal,
      })
      .then((response) => {
        if (controller.signal.aborted || requestSeq !== requestSeqRef.current) {
          return;
        }
        const payload = readPayload(response);
        const rows = Array.isArray(payload?.bases)
          ? payload.bases.filter(isOwnBase)
          : [];
        const failed =
          !payload ||
          (payload.complete !== true && payload.code !== 'SCOPE_INCOMPLETE');
        if (failed) {
          setBases(null);
          setListError(
            t(
              ERROR_KEYS[payload?.code ?? ''] ??
                'settings.memberResourceGatewayMcpListFailed',
            ),
          );
          return;
        }
        setBases(rows);
        setListError('');
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || requestSeq !== requestSeqRef.current) {
          return;
        }
        setBases(null);
        setListError(
          error instanceof ApiClientError
            ? [error.reason, error.message].filter(Boolean).join(': ')
            : t('settings.memberResourceGatewayMcpListFailed'),
        );
      });
    return () => {
      controller.abort();
    };
  }, [api, busy, casdoorUserId, readyToRead, t]);

  const verifyHint = !summary?.businessKeyStored
    ? t('settings.memberResourceGatewayVerifyNeedKey')
    : summary.modelState !== 'MODELS_READY'
      ? t('settings.memberResourceGatewayVerifyNeedModels')
      : '';

  function verificationTitle(): string {
    if (!verification) return '';
    if (verification.status === 'PASSED') {
      return t('settings.memberResourceGatewayMcpOk');
    }
    if (verification.status === 'PARTIAL') {
      return t('settings.memberResourceGatewayMcpPartial');
    }
    if (verifyCode === 'MCP_AUTH_REJECTED') {
      return t('settings.memberResourceGatewayMcpAuthFailed');
    }
    if (verification.stage === 'LIST_BASES') {
      return t('settings.memberResourceGatewayMcpListFailed');
    }
    return t(
      ERROR_KEYS[verifyCode] ?? 'settings.memberResourceGatewayMcpFailed',
    );
  }

  function verificationDetail(): string {
    if (!verification) return '';
    if (verification.status === 'PASSED') {
      return bases && bases.length > 0
        ? t('settings.memberResourceGatewayOwnCount', { count: bases.length })
        : t('settings.memberResourceGatewayOwnEmpty');
    }
    if (verification.status === 'PARTIAL') {
      return t('settings.memberResourceGatewayReverify');
    }
    if (verifyCode === 'MCP_AUTH_REJECTED') {
      return t('settings.memberResourceGatewayAuthHint');
    }
    return listError;
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-w-2xl'>
        <DialogHeader>
          <DialogTitle>{t('settings.memberResourceGatewayTitle')}</DialogTitle>
          <DialogDescription>{displayName}</DialogDescription>
        </DialogHeader>
        <div className='space-y-3 text-sm'>
          {!configured ? (
            <p>{t('settings.memberResourceGatewayUnconfigured')}</p>
          ) : null}
          <p>
            {summary?.businessKeyStored
              ? t('settings.memberResourceGatewayUserReady')
              : t('settings.memberResourceGatewayUserMissing')}
          </p>
          <p>
            {summary?.modelState === 'MODELS_READY'
              ? t('settings.memberResourceGatewayModelsReady')
              : t('settings.memberResourceGatewayModelsMissing')}
          </p>
          {summary?.confirmedAt ? (
            <p className='text-muted-foreground'>
              {t('settings.memberResourceGatewayConfirmedAt', {
                time: summary.confirmedAt,
              })}
            </p>
          ) : null}
          {summary?.requestId ? (
            <p className='text-muted-foreground'>{summary.requestId}</p>
          ) : null}
          {!hasToken ? (
            <p>{t('settings.memberResourceGatewayNeedToken')}</p>
          ) : null}
          <div className='flex flex-wrap gap-2'>
            {showEnsure ? (
              <Button
                type='button'
                disabled={!canExecute || !configured || busy !== ''}
                onClick={() => void run('ensure')}
              >
                {retrieveKey
                  ? t('settings.memberResourceGatewayRetrieveKey')
                  : t('settings.memberResourceGatewayEnsure')}
              </Button>
            ) : null}
            <Button
              type='button'
              variant='outline'
              disabled={!canExecute || !configured || !hasToken || busy !== ''}
              onClick={() => void run('models')}
            >
              {summary?.modelState === 'MODELS_READY'
                ? t('settings.memberResourceGatewayRemodel')
                : t('settings.memberResourceGatewayModels')}
            </Button>
            {canPreview ? (
              <Button
                type='button'
                variant='outline'
                disabled={
                  !readyToRead || busy !== '' || reading || verifying || listing
                }
                onClick={() => void readKnowledgeBases(true)}
              >
                {verifying
                  ? t('settings.memberResourceGatewayVerifying')
                  : t('settings.memberResourceGatewayVerify')}
              </Button>
            ) : null}
          </div>
          {canPreview && resourceFlagsReady && verifyHint ? (
            <p className='text-muted-foreground'>{verifyHint}</p>
          ) : null}
          {verification ? (
            <div className='space-y-1 rounded-md border p-3'>
              <div className='flex flex-wrap items-center gap-2'>
                <Badge
                  variant={
                    verification.status === 'PASSED'
                      ? 'default'
                      : verification.status === 'PARTIAL'
                        ? 'secondary'
                        : 'destructive'
                  }
                >
                  {verificationTitle()}
                </Badge>
                <span>{verificationDetail()}</span>
                <span className='text-muted-foreground'>
                  {t('settings.memberResourceGatewayDuration', {
                    ms: verification.durationMs,
                  })}
                </span>
              </div>
              <p className='text-muted-foreground'>{verification.checkedAt}</p>
              <Collapsible>
                <CollapsibleTrigger className='text-muted-foreground underline'>
                  {t('settings.memberResourceGatewayDetails')}
                </CollapsibleTrigger>
                <CollapsibleContent className='space-y-1 pt-2'>
                  {verification.protocolVersion ? (
                    <p>
                      {t('settings.memberResourceGatewayProtocolVersion')}:{' '}
                      {verification.protocolVersion}
                    </p>
                  ) : null}
                  <p>
                    {t('settings.memberResourceGatewayStage')}:{' '}
                    {verification.stage}
                  </p>
                  {verifyRequestId ? (
                    <p>
                      {t('settings.memberResourceGatewayRequestId')}:{' '}
                      {verifyRequestId}
                    </p>
                  ) : null}
                </CollapsibleContent>
              </Collapsible>
            </div>
          ) : null}
          {canPreview && readyToRead ? (
            <div className='space-y-2'>
              <div className='flex items-center justify-between gap-2'>
                <h3 className='font-medium'>
                  {t('settings.memberResourceGatewayOwnBases')}
                </h3>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  disabled={busy !== '' || reading || listing}
                  onClick={() => void readKnowledgeBases(false)}
                >
                  {t('settings.memberResourceGatewayRefresh')}
                </Button>
              </div>
              {listError && !verification ? <p>{listError}</p> : null}
              {bases ? (
                bases.length === 0 && !listError ? (
                  <p>{t('settings.memberResourceGatewayOwnEmpty')}</p>
                ) : bases.length > 0 ? (
                  <div className='max-h-64 overflow-auto rounded-md border'>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>
                            {t('settings.memberResourceGatewayBaseName')}
                          </TableHead>
                          <TableHead>
                            {t('settings.memberResourceGatewayBaseId')}
                          </TableHead>
                          <TableHead>
                            {t('settings.memberResourceGatewayBaseType')}
                          </TableHead>
                          <TableHead>
                            {t('settings.memberResourceGatewayBaseAccess')}
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {bases.map((base) => (
                          <TableRow key={base.id}>
                            <TableCell className='whitespace-normal break-all'>
                              {base.name}
                            </TableCell>
                            <TableCell className='whitespace-normal break-all'>
                              {base.id}
                            </TableCell>
                            <TableCell className='whitespace-normal'>
                              {base.type === 'document'
                                ? t(
                                    'settings.memberResourceGatewayTypeDocument',
                                  )
                                : base.type}
                            </TableCell>
                            <TableCell>
                              {base.writable
                                ? t('settings.memberResourceGatewayWritable')
                                : t('settings.memberResourceGatewayReadOnly')}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                ) : null
              ) : null}
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
