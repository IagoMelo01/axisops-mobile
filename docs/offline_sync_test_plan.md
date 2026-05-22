# Plano de testes offline/online

Este documento descreve os cenários manuais e automatizados adicionados para garantir o funcionamento da sincronização offline.

## Testes automatizados

Execute `npm test` para validar as regras de negócio que gerenciam o estado de rede e a apresentação dos alertas de fila. Os casos cobrem:

- Interpretação dos estados expostos pelo detector de rede (NetInfo ou fallback) e detecção de transições online/offline.
- Geração das mensagens visuais utilizadas no banner e no alerta de formulários pendentes.

## Cenários manuais recomendados

1. **Perda e retomada de conexão**
   - Abra o aplicativo autenticado.
   - Desative a conexão de dados/wi-fi.
   - Verifique o banner principal e o alerta compacto do módulo (ex.: Abastecimento) exibindo "Sem conexão".
   - Reative a conexão e confirme a mudança automática do status e a execução da sincronização (banner volta para "Tudo sincronizado").
2. **Envio de formulário offline**
   - Com a conexão desligada, cadastre um abastecimento.
   - Confirme o alerta indicando formulários aguardando envio e o contador de pendências atualizado.
   - Reative a conexão e confira a mudança do alerta para estado de envio até concluir.
3. **Erros de envio**
   - Force uma falha no envio (ex.: utilizar credenciais expiradas ou endpoint inválido em ambiente de testes).
   - Assegure que o alerta destaque "envio com erro" e ofereça a ação de reenviar manualmente via toque.
4. **Sincronização manual**
   - Com itens pendentes e conexão restabelecida, toque no alerta ou no banner.
   - Confirme que o processamento é disparado imediatamente e o contador é atualizado ao finalizar.

> **Observação:** Em dispositivos sem `@react-native-community/netinfo` instalado, o fallback baseado em `expo-network` é utilizado automaticamente, mantendo os cenários acima válidos.
