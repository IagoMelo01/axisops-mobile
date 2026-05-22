# Guia de Modo Offline e Sincronização

## Visão geral da arquitetura offline
- **Persistência local:** o app armazena token, perfil e indicador de sessão offline via `expo-secure-store`, com fallback para `AsyncStorage`. Isso garante que um perfil autenticado possa ser reutilizado sem rede imediata. 【F:src/contexts/AuthContext.js†L94-L113】【F:src/utils/secureStorage.js†L1-L52】
- **Sessão offline biométrica:** ao detectar hardware biométrico disponível e com cadastro ativo, o contexto de autenticação permite retomar a sessão com `LocalAuthentication.authenticateAsync`, marcando o uso offline até nova validação online. 【F:src/contexts/AuthContext.js†L134-L204】【F:src/contexts/AuthContext.js†L265-L289】
- **Camada de sincronização planejada:** o plano de trabalho propõe armazenar dados mestres (perfil, entidades, veículos) e filas de envios (`outbox`) em um banco local, com downloads incrementais e reenvio sequencial para API. 【F:docs/offline_sync_plan.md†L52-L107】
- **Fluxo de revalidação:** após usar a sessão offline, o app exige nova autenticação com rede para renovar token e perfil via `/profile`, reduzindo risco de credenciais desatualizadas. 【F:src/contexts/AuthContext.js†L194-L259】

## Requisitos de plataforma e limitações
- **Dependências principais:** o projeto usa Expo SDK 54 com `expo-local-authentication`, `expo-secure-store`, `@react-native-async-storage/async-storage` e `@react-native-community/netinfo`, compondo a base de biometria, armazenamento seguro e detecção de conectividade. 【F:package.json†L15-L38】
- **Suporte biométrico obrigatório para offline:** sem hardware ou cadastro biométrico, a retomada offline é bloqueada até que o dispositivo habilite essa função. 【F:src/contexts/AuthContext.js†L154-L189】【F:src/contexts/AuthContext.js†L265-L289】
- **Limite de uso da sessão offline:** cada sessão armazenada pode ser usada uma única vez antes de exigir reconexão, prevenindo acessos indefinidos sem validação. 【F:src/contexts/AuthContext.js†L166-L188】
- **Sincronização de dados em cache:** enquanto a arquitetura de cache avançado (templates, rotas, outbox) está planejada, a versão atual só garante persistência de credenciais; módulos de checklist, RDA, abastecimento e despesas ainda dependem de rede para dados operacionais. 【F:docs/offline_sync_plan.md†L12-L51】【F:docs/offline_sync_plan.md†L52-L107】

## Orientações para usuários finais
### Login biométrico e acesso offline
1. Faça login online ao menos uma vez para gerar token e perfil armazenados com segurança. 【F:src/screens/LoginScreen.js†L29-L72】【F:src/contexts/AuthContext.js†L194-L259】
2. Ative reconhecimento biométrico no dispositivo (Face ID, Touch ID ou equivalente). O app verifica automaticamente se há hardware e cadastros válidos. 【F:src/contexts/AuthContext.js†L265-L289】
3. Ao perder conexão, abra o app e escolha "Entrar com biometria". Um prompt solicitará autenticação local; após sucesso, a sessão é retomada até que seja necessário sincronizar novamente. 【F:src/screens/LoginScreen.js†L92-L118】【F:src/contexts/AuthContext.js†L134-L204】
4. Se a sessão offline já tiver sido usada, será exibido aviso pedindo reconexão para validar credenciais antes de liberar novo ciclo offline. 【F:src/screens/LoginScreen.js†L82-L111】【F:src/contexts/AuthContext.js†L166-L188】

### Dados em cache e sincronização
- **Antes de sair para campo:** enquanto os caches operacionais estiverem em implantação, garanta conexão para carregar listas recentes (checklists, rotas, veículos). 【F:docs/offline_sync_plan.md†L12-L51】
- **Durante o uso offline:** alterações como respostas de checklists, fechamentos de rotas e lançamentos de abastecimento devem ser armazenadas no dispositivo e enviadas quando a fila de sincronização for liberada (ver seção de troubleshooting). 【F:docs/offline_sync_plan.md†L52-L107】
- **Ao reconectar:** mantenha o app aberto até concluir sincronização bidirecional; dados pendentes são enviados em ordem de prioridade (RDA, checklists, abastecimentos, despesas). 【F:docs/offline_sync_plan.md†L67-L91】

## Troubleshooting de conexão e reenvio
- **Falha na biometria:** confirme que a biometria está cadastrada no sistema operacional e tente novamente. Caso persista, reconecte-se para novo login online e revalidação. 【F:src/contexts/AuthContext.js†L166-L204】
- **Sem sessão offline disponível:** isso ocorre se nunca houve login online, se o token expirou ou se a sessão offline já foi usada. Realize autenticação com internet para renovar o cache seguro. 【F:src/contexts/AuthContext.js†L166-L212】
- **Pendências não enviadas:** abra o app em área com conexão estável e aguarde o serviço de sincronização processar a fila. Em caso de erro, identifique o item, revise anexos e tente reenviar manualmente conforme controle da outbox. 【F:docs/offline_sync_plan.md†L58-L91】
- **Desalinhamento de dados após reconexão:** se uma rota ou checklist apresentar conflito, siga o fluxo de resolução sugerido (mesclar, descartar ou reenviar) para evitar duplicidades. 【F:docs/offline_sync_plan.md†L92-L103】

Este guia deve acompanhar as evoluções do modo offline, alinhando expectativas de usuários e requisitos técnicos durante a implantação do recurso.
