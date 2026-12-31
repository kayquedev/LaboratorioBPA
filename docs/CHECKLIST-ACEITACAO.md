# Checklist de aceitação — KODE Maps

Marcar `[x]` só com evidência. Itens com `*` exigem aparelho físico.

- [ ] Importar dois CSVs de microáreas e Vinculados; reimportar sem duplicação nem perda de edições manuais.
- [ ] Entrar no APK, baixar dados/mapa e desconectar.
- [ ] * Capturar GPS físico, editar imóvel, adicionar família e imóvel rural; salvar.
- [ ] * Fechar completamente o app e reabrir sem internet; confirmar dados e pendências.
- [ ] Reconectar, sincronizar e verificar registros e pendências resolvidas no painel.
- [ ] Alterar no painel e receber a alteração no app após sincronizar.
- [ ] Editar o mesmo imóvel no celular offline e no painel; mostrar conflito e resolver sem perda silenciosa.
- [ ] Simular timeout após o commit, queda de rede, erro em uma família, grande volume e edição durante envio; sem duplicação ou perda.
- [ ] Trocar conta/servidor e confirmar isolamento; voltar à conta original e recuperar as pendências.
- [ ] Consultar por CPF/CNS, prontuário, microárea, tipo, bairro, referência, período e GPS; abrir ficha completa.
- [ ] Validar mapa com mais de 100 resultados e app com mais de 500 imóveis.
- [ ] Excluir/restaurar/transferir conforme regras; sincronizar sem ressurreição indevida.
- [ ] Baixar APK via domínio e instalar em aparelho físico; validar HTTPS e API.
- [ ] Gerar CSV My Maps preservando o contrato atual; importação manual no Google feita pelo usuário.

## Evidências automatizadas (rodar antes do deploy)

```powershell
cd app; npm test; npm run typecheck
cd ..\bpa-lab-sgp; npm test
```
