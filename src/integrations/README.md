# Integrações externas

Tudo o que depende de serviços de terceiros passa por `src/integrations/index.ts`. Para ligar uma integração, troque só o corpo da função; as telas continuam iguais.

Desde o modelo de 27/10/2026 a Geralindica **não atende o cliente e não movimenta dinheiro**: não há robô de WhatsApp, Cotaí, gateway de Pix nem saque. O consultor faz o atendimento e os Pix (para o indicador e para a Geralindica) por fora, e só **registra a venda** na plataforma.

| Integração | Função | Hoje | Para ativar |
|---|---|---|---|
| QR Code → chat interno | rota `/q/:codigo` + `abrir_qr()` + `iniciar_conversa()` | **Real.** Conta o escaneamento e abre o chat com o **consultor do indicador** (sem WhatsApp: ninguém troca contato por fora) | Ligar login anônimo no Supabase |
| Gov.br | (manual) `src/components/painel/Contrato.tsx` | A pessoa assina o PDF em assinador.iti.br e envia; o admin confere em Usuários | Depois: ZapSign ou Clicksign (automático, pago) |

Credenciais de serviços **nunca** vão para o front-end: devem ficar em Supabase Edge Functions com secrets.
