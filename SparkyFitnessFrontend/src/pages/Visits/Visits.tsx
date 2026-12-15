import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { instantHourMinute, instantToDay } from '@workspace/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import ConfirmationDialog from '@/components/ui/ConfirmationDialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  useDeleteVisit,
  useVisits,
  type HealthAppointment,
} from '@/hooks/Visits/useVisits';
import VisitDialog from './VisitDialog';
import { visitTypeLabel } from './visitType';

/** How many visits are drawn at first, and added by each "Show more". */
const PAGE_SIZE = 50;
const ALL_TYPES = 'all';
const UPCOMING = 'upcoming';

const typeOf = (visit: HealthAppointment) => visit.appointment_type || 'other';

const VisitsPage = () => {
  const { t } = useTranslation();
  const { timezone, formatDate, formatTime } = usePreferences();
  const visits = useVisits();
  const deleteMutation = useDeleteVisit();

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState(ALL_TYPES);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<HealthAppointment | null>(null);
  const [deleting, setDeleting] = useState<HealthAppointment | null>(null);

  const records = useMemo(() => visits.data ?? [], [visits.data]);
  const types = useMemo(
    () =>
      [...new Set(records.map(typeOf))].sort((a, b) =>
        visitTypeLabel(t, a).localeCompare(visitTypeLabel(t, b))
      ),
    [records, t]
  );
  // The last visit of a type can be deleted while that type is picked.
  const activeType = types.includes(typeFilter) ? typeFilter : ALL_TYPES;

  // Upcoming visits first, the next one on top, then past ones newest first.
  // "Now" is when the list was last read, so a row only moves on a refresh.
  const now = visits.dataUpdatedAt;
  const matches = useMemo(() => {
    const query = search.trim().toLowerCase();
    const found = records
      .filter(
        (visit) =>
          (activeType === ALL_TYPES || typeOf(visit) === activeType) &&
          [visit.title || visitTypeLabel(t, typeOf(visit)), visit.location]
            .join('\n')
            .toLowerCase()
            .includes(query)
      )
      .map((visit) => ({ visit, at: Date.parse(visit.scheduled_at) }));
    return [
      ...found.filter(({ at }) => at >= now).sort((a, b) => a.at - b.at),
      ...found.filter(({ at }) => at < now).sort((a, b) => b.at - a.at),
    ];
  }, [records, search, activeType, now, t]);

  const groups: { key: string; visits: HealthAppointment[] }[] = [];
  for (const { visit, at } of matches.slice(0, limit)) {
    const key = at >= now ? UPCOMING : instantToDay(at, timezone).slice(0, 4);
    const last = groups.at(-1);
    if (last?.key === key) last.visits.push(visit);
    else groups.push({ key, visits: [visit] });
  }

  const when = (visit: HealthAppointment) => {
    const { hour, minute } = instantHourMinute(visit.scheduled_at, timezone);
    // Midnight is what a record with a date and no time is stored as.
    return hour === 0 && minute === 0
      ? formatDate(visit.scheduled_at)
      : `${formatDate(visit.scheduled_at)} · ${formatTime(visit.scheduled_at)}`;
  };

  return (
    <div className="container mx-auto max-w-3xl space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">{t('nav.visits', 'Visits')}</h1>
        <Button onClick={() => setAddOpen(true)}>
          <Plus className="mr-2 h-4 w-4" />
          {t('visits.add', 'Add visit')}
        </Button>
      </div>

      {visits.isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : visits.isError ? (
        <Card>
          <CardContent
            role="alert"
            className="py-10 text-center text-destructive"
          >
            {t('visits.loadFailed', 'Could not load your visits.')}
          </CardContent>
        </Card>
      ) : records.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-muted-foreground">
            {t(
              'visits.empty',
              'No visits yet. Add your past and upcoming doctor visits to keep them in one place.'
            )}
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
              <Input
                type="search"
                className="pl-9"
                aria-label={t('visits.search', 'Search title or place')}
                placeholder={t('visits.search', 'Search title or place')}
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setLimit(PAGE_SIZE);
                }}
              />
            </div>
            <Select
              value={activeType}
              onValueChange={(value) => {
                setTypeFilter(value);
                setLimit(PAGE_SIZE);
              }}
            >
              <SelectTrigger
                className="sm:w-52"
                aria-label={t('visits.filterType', 'Filter by type')}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_TYPES}>
                  {t('visits.allTypes', 'All types')}
                </SelectItem>
                {types.map((type) => (
                  <SelectItem key={type} value={type}>
                    {visitTypeLabel(t, type)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <p className="text-sm text-muted-foreground" aria-live="polite">
            {matches.length === 0
              ? t('visits.noMatches', 'No visits match your search.')
              : t('visits.count', {
                  count: matches.length,
                  defaultValue_one: '{{count}} visit',
                  defaultValue_other: '{{count}} visits',
                })}
          </p>

          {groups.map((group) => (
            <section key={group.key} className="space-y-2">
              <h2 className="text-lg font-semibold">
                {group.key === UPCOMING
                  ? t('visits.upcoming', 'Upcoming')
                  : group.key}
              </h2>
              <Card>
                <CardContent className="p-0">
                  <ul className="divide-y">
                    {group.visits.map((visit) => (
                      <li
                        key={visit.id}
                        className="flex items-center justify-between gap-2 p-3"
                      >
                        <div className="min-w-0 wrap-break-word">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="min-w-0 font-medium">
                              {visit.title || visitTypeLabel(t, typeOf(visit))}
                            </span>
                            {visit.title && (
                              <Badge variant="secondary">
                                {visitTypeLabel(t, typeOf(visit))}
                              </Badge>
                            )}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {when(visit)}
                            {visit.location ? ` · ${visit.location}` : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={t('common.edit', 'Edit')}
                            onClick={() => setEditing(visit)}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={t('visits.deleteTitle', 'Delete visit')}
                            onClick={() => setDeleting(visit)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            </section>
          ))}

          {matches.length > limit && (
            <Button
              variant="outline"
              className="w-full"
              onClick={() => setLimit(limit + PAGE_SIZE)}
            >
              {t('visits.showMore', 'Show more')}
            </Button>
          )}
        </>
      )}

      {(addOpen || editing) && (
        <VisitDialog
          key={editing?.id ?? 'new'}
          open
          onOpenChange={(open) => {
            if (!open) {
              setAddOpen(false);
              setEditing(null);
            }
          }}
          visit={editing}
        />
      )}

      <ConfirmationDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('visits.deleteTitle', 'Delete visit')}
        description={t(
          'visits.deleteMessage',
          'Delete this visit? This cannot be undone.'
        )}
        variant="destructive"
        confirmLabel={t('common.delete', 'Delete')}
        onConfirm={() => {
          if (deleting) deleteMutation.mutate(deleting.id);
          setDeleting(null);
        }}
      />
    </div>
  );
};

// Visits are the owner's own: the server never shares them with someone
// acting for the owner, so nothing is read then.
const Visits = () => {
  const { t } = useTranslation();
  const { activeUserId, isActingOnBehalf } = useActiveUser();
  if (isActingOnBehalf) {
    return (
      <p className="p-6 text-center text-sm text-muted-foreground">
        {t(
          'visits.ownerOnly',
          'Only the account owner can see and change visits.'
        )}
      </p>
    );
  }
  return <VisitsPage key={activeUserId ?? ''} />;
};

export default Visits;
