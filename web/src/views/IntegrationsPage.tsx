import { Integrations } from '../components/Integrations'
import { t } from '../i18n'
import { PageTitle } from './Library'

/** «Интеграции» — своим разделом в меню: Spotify, YouTube Music, Яндекс Музыка, VK и сравнение с библиотекой */
export function IntegrationsPage() {
  return (
    <div>
      <PageTitle>{t('nav.integrations')}</PageTitle>
      <Integrations />
    </div>
  )
}
