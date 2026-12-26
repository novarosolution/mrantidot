import { RefreshControl, ScrollView, View } from 'react-native';
import { BellRing, CreditCard, FileText, Headset, RefreshCw, UserRound, Wrench } from 'lucide-react-native';
import { HUB_TONES, HubCard, HubGrid, HubHero, HubSection, hubStyles, pl, useAmcHub } from '@/components/admin/amc/HubCards';
import { formatINR } from '@/components/charts/chartFormat';
import { AdminListShell } from '@/components/kit/AdminListShell';
import { ListEmptyRetry } from '@/components/ui/ListEmptyRetry';
import { Spinner } from '@/components/ui/Spinner';
import { adminRoutes } from '@/lib/routes';
import { useWideWebLayout } from '@/lib/webAdmin';

/** Reminders hub: personal tasks, renewals, payments, service visits, invoices and support calls — with counts. */
export default function AdminRemindersHubScreen() {
  const wide = useWideWebLayout();
  const { data, error, refreshing, load, refresh } = useAmcHub('Could not load reminders');

  return (
    <AdminListShell title="Reminders" subtitle="Tasks, renewals, payments, visits and calls in one place" backFallback={adminRoutes.team}>
      <ScrollView contentContainerStyle={hubStyles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}>
        <HubHero icon={BellRing} title="Reminders" sub="Stay on top of all your important tasks and deadlines" />

        {!data ? (
          error ? (
            <ListEmptyRetry message={error} onRetry={() => void load()} />
          ) : (
            <View style={hubStyles.loading}>
              <Spinner />
            </View>
          )
        ) : (
          <>
            <HubSection title="Active reminders" pill="6 types" />
            <HubGrid wide={wide}>
              {[
                <HubCard
                  key="personal"
                  icon={UserRound}
                  title="Personal"
                  count={data.personal.open}
                  lead="Personal reminders"
                  desc={`${data.personal.today} today · ${data.personal.overdue} overdue — your own tasks and notes`}
                  tone={HUB_TONES.gold}
                  href={adminRoutes.reminders}
                />,
                <HubCard
                  key="renewals"
                  icon={RefreshCw}
                  title="Renewals"
                  count={data.renewals.total}
                  lead="Renewal reminders"
                  desc={`${pl(data.renewals.expiring, 'contract ends', 'contracts end')} in ${data.soonDays} days · ${data.renewals.expired} ended, not renewed`}
                  tone={HUB_TONES.blue}
                  href={adminRoutes.contracts}
                />,
                <HubCard
                  key="payments"
                  icon={CreditCard}
                  title="Payments"
                  count={data.payments.count}
                  lead="Payment outstanding"
                  desc={`${formatINR(data.payments.due)} to collect · ${pl(data.payments.jobs, 'job bill')} · ${pl(data.payments.contracts, 'contract')}`}
                  tone={HUB_TONES.orange}
                  href={adminRoutes.outstanding}
                />,
                <HubCard
                  key="service"
                  icon={Wrench}
                  title="Service"
                  count={data.service.total}
                  lead="Service schedule"
                  desc={`${pl(data.service.contractVisits, 'contract visit')} due this week${data.service.overdue ? ` (${data.service.overdue} overdue)` : ''} · ${pl(data.service.bookingsToday, 'booking')} today`}
                  tone={HUB_TONES.violet}
                  href={{ pathname: adminRoutes.contracts, params: { tab: 'visits' } }}
                />,
                <HubCard
                  key="invoices"
                  icon={FileText}
                  title="Invoices"
                  count={data.invoices.month}
                  lead="Invoice generation"
                  desc={`${pl(data.invoices.today, 'invoice')} today · ${data.invoices.month} this month`}
                  tone={HUB_TONES.pink}
                  href={adminRoutes.invoices}
                />,
                <HubCard
                  key="support"
                  icon={Headset}
                  title="Support calls"
                  count={data.support.open}
                  lead="Open complaints"
                  desc={`${data.support.openedMonth} received · ${data.support.closedMonth} closed this month`}
                  tone={HUB_TONES.red}
                  href={adminRoutes.support}
                />,
              ]}
            </HubGrid>
          </>
        )}
      </ScrollView>
    </AdminListShell>
  );
}
