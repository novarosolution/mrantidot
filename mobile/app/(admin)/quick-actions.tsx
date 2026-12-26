import { RefreshControl, ScrollView, View } from 'react-native';
import {
  CalendarClock,
  CalendarPlus,
  CalendarX2,
  ClipboardCheck,
  ClipboardList,
  CreditCard,
  FileText,
  Headset,
  ListChecks,
  MessageSquareText,
  UserRoundCheck,
  UsersRound,
  Zap,
} from 'lucide-react-native';
import { HUB_TONES, HubCard, HubGrid, HubHero, HubSection, hubStyles, pl, useAmcHub } from '@/components/admin/amc/HubCards';
import { formatINR } from '@/components/charts/chartFormat';
import { AdminListShell } from '@/components/kit/AdminListShell';
import { ListEmptyRetry } from '@/components/ui/ListEmptyRetry';
import { Spinner } from '@/components/ui/Spinner';
import { adminRoutes } from '@/lib/routes';
import { useWideWebLayout } from '@/lib/webAdmin';

/**
 * Quick actions: the office's most used pages in one place — enquiries, employees, invoices,
 * leave entry and leave status (as in the old app), plus bookings, payments, contracts and calls.
 */
export default function AdminQuickActionsScreen() {
  const wide = useWideWebLayout();
  const { data, error, refreshing, load, refresh } = useAmcHub('Could not load quick actions');

  return (
    <AdminListShell title="Quick actions" subtitle="Your most used features in one place" backFallback={adminRoutes.team}>
      <ScrollView contentContainerStyle={hubStyles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}>
        <HubHero icon={Zap} title="Quick actions" sub="Access your most used features instantly" />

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
            <HubSection title="Available actions" pill="5 available" />
            <HubGrid wide={wide}>
              {[
                <HubCard
                  key="enquiry"
                  icon={MessageSquareText}
                  title="Enquiry"
                  count={data.inquiries.open}
                  lead="Manage enquiries"
                  desc={`View and respond to customer enquiries · ${data.inquiries.new} new · ${pl(data.inquiries.dueToday, 'call-back')} due`}
                  tone={HUB_TONES.gold}
                  href={adminRoutes.inquiries}
                />,
                <HubCard
                  key="employee"
                  icon={UsersRound}
                  title="Employee"
                  count={data.employees.total}
                  lead="Staff management"
                  desc={`Handle employee data and operations · ${data.employees.staff} office staff · ${pl(data.employees.technicians, 'technician')}`}
                  tone={HUB_TONES.blue}
                  href={adminRoutes.employees}
                />,
                <HubCard
                  key="invoices"
                  icon={FileText}
                  title="Invoices"
                  count={data.invoices.month}
                  lead="Invoices management"
                  desc={`Handle invoice data and operations · GST and non-GST · ${data.invoices.month} this month · ${data.invoices.today} today`}
                  tone={HUB_TONES.orange}
                  // The count is this month's bills, so open the page on This month (GST + Non-GST tabs add up to it).
                  href={{ pathname: adminRoutes.invoices, params: { when: 'month' } }}
                />,
                <HubCard
                  key="leave-entry"
                  icon={CalendarX2}
                  title="Leave entry"
                  lead="Leave management"
                  desc="Record leave for a technician, with dates, type and a document"
                  tone={HUB_TONES.pink}
                  href={{ pathname: adminRoutes.leave, params: { add: '1' } }}
                />,
                <HubCard
                  key="leave-status"
                  icon={ListChecks}
                  title="Leave status"
                  count={data.leave.pending}
                  lead="Leave management"
                  desc={`Review and manage leave requests · ${data.leave.pending} waiting · ${data.leave.onLeaveToday} on leave today`}
                  tone={HUB_TONES.red}
                  href={adminRoutes.leave}
                />,
              ]}
            </HubGrid>

            <HubSection title="More shortcuts" pill="7 more" />
            <HubGrid wide={wide}>
              {[
                <HubCard
                  key="new-booking"
                  icon={CalendarPlus}
                  title="New booking"
                  lead="Book for a customer"
                  desc={`Pick the customer, service, date and time · ${pl(data.service.bookingsToday, 'booking')} today`}
                  tone={HUB_TONES.green}
                  href={adminRoutes.bookingCreate}
                />,
                <HubCard
                  key="customers"
                  icon={UserRoundCheck}
                  title="Customers"
                  count={data.customers.total}
                  lead="Customer base"
                  desc={`Address, call and details · ${data.customers.newMonth} new this month`}
                  tone={HUB_TONES.teal}
                  href={adminRoutes.customers}
                />,
                <HubCard
                  key="payments"
                  icon={CreditCard}
                  title="Payments"
                  count={data.payments.count}
                  lead="Payment outstanding"
                  desc={`${formatINR(data.payments.due)} to collect · ${pl(data.payments.jobs, 'job bill')} · ${pl(data.payments.contracts, 'contract')}`}
                  tone={HUB_TONES.orange}
                  // Only contracts owe money → open that tab, so the page shows what the count is about.
                  href={
                    data.payments.jobs === 0 && data.payments.contracts > 0
                      ? { pathname: adminRoutes.outstanding, params: { source: 'contracts' } }
                      : adminRoutes.outstanding
                  }
                />,
                <HubCard
                  key="expiry"
                  icon={CalendarClock}
                  title="Expiry alerts"
                  count={data.renewals.total}
                  lead="Contract renewals"
                  desc={`${data.renewals.expiring} ending in ${data.soonDays} days · ${data.renewals.expired} ended, not renewed`}
                  tone={HUB_TONES.gold}
                  href={adminRoutes.contracts}
                />,
                <HubCard
                  key="support"
                  icon={Headset}
                  title="Support calls"
                  count={data.support.open}
                  lead="Complaints"
                  desc={`${data.support.openedMonth} received · ${data.support.closedMonth} closed this month`}
                  tone={HUB_TONES.red}
                  href={adminRoutes.support}
                />,
                <HubCard
                  key="desk"
                  icon={ClipboardList}
                  title="Services desk"
                  lead="Jobs, visits and tracking"
                  // Same numbers as the Services page's "Service manage" card it opens.
                  desc={`${pl(data.service.unassigned, 'booking')} waiting for a technician · ${pl(data.service.openToday, 'visit')} today`}
                  tone={HUB_TONES.violet}
                  href={adminRoutes.serviceDesk}
                />,
                <HubCard
                  key="audits"
                  icon={ClipboardCheck}
                  title="Audit report"
                  lead="Site audits"
                  desc="Write and share an audit report for a customer site"
                  tone={HUB_TONES.blue}
                  href={adminRoutes.audits}
                />,
              ]}
            </HubGrid>
          </>
        )}
      </ScrollView>
    </AdminListShell>
  );
}
