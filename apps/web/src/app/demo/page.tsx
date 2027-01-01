import { translate } from '@salon/i18n';
import { DemoPeople } from '@/components/account';
import { Focused } from '@/components/ui';
import { serverLocale } from '@/lib/locale';

export default async function Page() {
  const locale = await serverLocale();
  return <Focused title={translate(locale, 'demo.title')} lead={translate(locale, 'demo.lead')}><DemoPeople /></Focused>;
}
