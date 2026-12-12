# -*- coding: utf-8 -*-
"""python -m autopilot — o terminal do autopilot (FR19; Épicos 01 e 02).

  status [projeto] [--json] [--todos] [--cache]   cada item na sua etapa, com o ator
  inbox [--json] [--cache]                        só o que está esperando VOCÊ, agrupado
  tick --uma-vez                                  roda as sondas, grava no SQLite, imprime o resumo
  daemon [--uma-vez] [--pausado] [--simular]      o orquestrador (02.1); --simular = 1 ciclo real SEM disparar:
                                                  imprime o que dispararia (argv) e por que o resto espera
  acao <nome> <projeto> <item> [--fala …] [--titulo …] [--politica k=v] [--url …] [--escopo video|canal]
                                                  um botão dele (02.6)
  relancar <projeto> <item>                       fecha a parada do autopilot (02.5)
  pausar | retomar                                o daemon segue sondando, mas não dispara (pausar)
  parar                                           pede ao daemon que saia limpo (os filhos ficam)
  nuvem --uma-vez [--simular] [--detalhes]        08.2: um envio do estado para a nuvem (Supabase); --simular imprime o que
                                                  subiria sem subir nada (não grava, não roda o sync, não toca a rede)
                                                  (os cliques do site, 08.3, só o DAEMON executa: este comando não os toca)
  donos [--so-trocados] [--json]                 09.1: o dono EFETIVO de cada etapa de cada projeto (padrão do registro × troca da
                                                  tabela `donos`, lida da última cópia em estado/donos.json); só LÊ, sem rede
  api [--host H] [--porta 5296]                   a API da tela (Épico 03); sem SYNKRA_TOKEN no .env = só 127.0.0.1
  processos-semente <arquivo.md> [--aplicar] [--saida X]
                                                  09.5: a lista de processos validada pelo dono (tabela em Markdown, ver
                                                  `autopilot/processos_semente.py`) vira SQL idempotente para colar no Supabase
                                                  (`supabase/seeds/processos.sql`). Sem --aplicar só mostra o que entraria. O PC não
                                                  escreve em `processos`: este comando nunca toca banco nem rede
  senha <pessoa>                                  define uma senha nova para uma pessoa do site (ex.: person_b) quando o e-mail de
                                                  «esqueci a senha» não chega: pede a senha duas vezes sem mostrar na tela e usa a
                                                  chave de serviço do .env do hub (a chave e a senha nunca são impressas)

Sem `--cache`, `status` e `inbox` rodam um tick (leem as fontes reais, só leitura) e gravam no SQLite —
EXCETO com o daemon no ar: aí leem o cache dele (dois processos tickando duplicariam o histórico).
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from .console import utf8


def _args(argv):
    ap = argparse.ArgumentParser(prog="python -m autopilot", description="Synkra Hub — autopilot")
    ap.add_argument("--loops", type=Path, default=None, help="pasta do registro (padrão: synkra-hub/loops)")
    ap.add_argument("--db", type=Path, default=None, help="SQLite (padrão: synkra-hub/estado/autopilot.db)")
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("status")
    s.add_argument("projeto", nargs="?")
    s.add_argument("--json", action="store_true")
    s.add_argument("--todos", action="store_true", help="inclui os itens concluídos")
    s.add_argument("--cache", action="store_true")
    i = sub.add_parser("inbox")
    i.add_argument("--json", action="store_true")
    i.add_argument("--cache", action="store_true")
    t = sub.add_parser("tick")
    t.add_argument("--uma-vez", action="store_true", required=True)
    d = sub.add_parser("daemon")
    d.add_argument("--uma-vez", action="store_true", help="um ciclo e sai")
    d.add_argument("--pausado", action="store_true", help="liga pausado (grava controle.json)")
    d.add_argument("--simular", action="store_true", help="um ciclo real sem disparar nada (imprime o plano)")
    a = sub.add_parser("acao")
    a.add_argument("nome")
    a.add_argument("projeto")
    a.add_argument("item")
    a.add_argument("--fala")
    a.add_argument("--titulo")
    a.add_argument("--url")
    a.add_argument("--politica", help="CHAVE=VALOR (botão decisao_politica)")
    a.add_argument("--escopo", choices=("video", "canal"))
    api = sub.add_parser("api")
    api.add_argument("--host", default=None, help="padrão: 0.0.0.0 com SYNKRA_TOKEN no .env, senão 127.0.0.1")
    api.add_argument("--porta", type=int, default=5296)
    n = sub.add_parser("nuvem")
    n.add_argument("--uma-vez", action="store_true", required=True)
    n.add_argument("--simular", action="store_true", help="imprime o que subiria; não sobe, não grava, não roda o sync")
    n.add_argument("--detalhes", action="store_true", help="com --simular: uma linha por chave")
    dn = sub.add_parser("donos")
    dn.add_argument("--so-trocados", action="store_true", help="só as etapas com troca (ou linha inválida)")
    dn.add_argument("--json", action="store_true")
    ps = sub.add_parser("processos-semente")
    ps.add_argument("arquivo", type=Path, help="o .md validado (tabela em Markdown, ver `tests/fixtures/processos-validados-exemplo.md`)")
    ps.add_argument("--aplicar", action="store_true", help="grava o SQL (sem isto é só um ensaio)")
    ps.add_argument("--saida", type=Path, default=None, help="onde gravar o SQL (padrão: supabase/seeds/processos.sql)")
    sn = sub.add_parser("senha")
    sn.add_argument("pessoa", help="o primeiro nome na tabela `pessoas` (person_a, person_b)")
    r = sub.add_parser("relancar")
    r.add_argument("projeto")
    r.add_argument("item")
    for nome in ("pausar", "retomar", "parar"):
        sub.add_parser(nome)
    return ap.parse_args(argv)


def _pasta(args) -> Path:
    from .estado import PASTA_ESTADO
    return Path(args.db).parent if args.db else PASTA_ESTADO


def _controle(args) -> int:
    from . import daemon
    pasta = _pasta(args)
    if args.cmd == "parar":
        dono = daemon.daemon_vivo(pasta)
        if not dono:
            print("o daemon não está no ar")
            return 0
        (pasta / "parar").write_bytes(b"1")
        print(f"pedido de parada gravado — o daemon (pid {dono.get('pid')}) sai em até 1 s depois do ciclo atual")
        return 0
    d = daemon.escrever_controle(pasta, pausado=args.cmd == "pausar", por=f"terminal ({args.cmd})")
    vivo = daemon.daemon_vivo(pasta)
    print(("⏸ pausado" if d["pausado"] else "▶ retomado") + " — "
          + (f"o daemon (pid {vivo.get('pid')}) lê isto no próximo ciclo" if vivo else "o daemon não está no ar agora; "
             "vale quando ele subir"))
    return 0


def _nuvem(args) -> int:
    from . import nuvem
    pasta = _pasta(args)
    db = Path(args.db) if args.db else pasta / "autopilot.db"
    if args.simular:
        print(nuvem.simular(pasta=pasta, db=db, loops=args.loops, detalhes=args.detalhes))
        return 0
    t = nuvem.do_ambiente(pasta=pasta, db=db, loops=args.loops)
    if t is None:
        print("🔴 nuvem desligada: faltam SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no .env do hub", file=sys.stderr)
        return 2
    r = t.passo()
    print(f"nuvem → {t.cfg.host}: {r.enviadas} chave(s) enviada(s) ({r.bytes_enviados / 1024:.1f} KB), {r.iguais} iguais, "
          f"{r.apagadas} apagada(s), links +{r.links_enviados} −{r.links_apagados}, {r.pedidos} pedido(s), {r.ms / 1000:.2f} s"
          + (f"\n🔴 {r.erro}" if r.erro else ("\n" + r.sync if r.sync else ""))
          + "\n(os cliques do site só o daemon executa; aqui nenhum é pego)")
    return 1 if r.erro else 0


def _donos(args) -> int:
    """09.1: o dono efetivo de cada etapa. Lê a última cópia da tabela `donos` (`estado/donos.json`); nunca toca a rede."""
    from . import daemon, donos, registro
    pasta = _pasta(args)
    try:
        reg = registro.carregar(args.loops)
    except registro.RegistroInvalido as exc:
        print(f"🔴 {exc}", file=sys.stderr)
        return 2
    copia = donos.ler_copia(pasta)
    trocas = pessoas_montar(copia)
    pausado = bool(daemon.ler_controle(pasta).get("pausado"))
    if args.json:
        etapas, orfas = donos.linhas_do_relatorio(reg, trocas, daemon_pausado=pausado)
        print(json.dumps({"copia_de": copia.quando, "aviso": copia.aviso, "etapas": etapas, "sem_etapa": orfas},
                         ensure_ascii=False, indent=1))
    else:
        print(donos.texto_do_relatorio(reg, copia, trocas, daemon_pausado=pausado, so_trocados=args.so_trocados))
    return 0


def pessoas_montar(copia) -> dict:
    from . import pessoas
    return pessoas.montar_trocas(copia.linhas)


def _simulacao(c) -> str:
    out = [f"SIMULAÇÃO (nada disparado) · {c.inicio} · {c.segundos:.1f} s"
           + (" · ⏸ controle.json = pausado (com o daemon pausado nada dispararia)" if c.pausado else "")]
    dec = c.decisao
    out.append(f"\ndispararia: {len(c.disparos)}")
    for d, _, argv in c.disparos:
        out.append(f"  ▶ {d.projeto:<22} {d.item.item:<12} {d.acao:<20} ({d.motivo})")
        out.append(f"      {json.dumps(argv, ensure_ascii=False)}")
    out.append(f"\nesperando (com motivo): {len(dec.bloqueios)}")
    for (p, it), motivo in sorted(dec.bloqueios.items()):
        out.append(f"  · {p:<22} {it:<12} {motivo}")
    if dec.pedidos_orfaos:
        out.append(f"\npedidos sem item: {len(dec.pedidos_orfaos)}")
    return "\n".join(out)


def main(argv=None) -> int:
    utf8()
    args = _args(argv)
    if args.cmd in ("pausar", "retomar", "parar"):
        return _controle(args)
    if args.cmd == "nuvem":
        return _nuvem(args)
    if args.cmd == "donos":
        return _donos(args)
    if args.cmd == "processos-semente":
        from . import processos_semente
        return processos_semente.principal(args.arquivo, args.aplicar, args.saida)
    if args.cmd == "senha":
        from . import senha
        return senha.principal(args.pessoa)
    if args.cmd == "api":
        from .api.app import rodar
        return rodar(host=args.host, porta=args.porta)
    if args.cmd == "daemon" and not args.simular:
        from . import daemon
        return daemon.principal(uma_vez=args.uma_vez, pausado=args.pausado, pasta=_pasta(args), db=args.db,
                                loops=args.loops)
    from . import registro, tick, vista
    from .estado import Estado, agora
    try:
        reg = registro.carregar(args.loops)
    except registro.RegistroInvalido as exc:
        print(f"🔴 {exc}", file=sys.stderr)
        return 2
    from . import donos
    donos.sincronizar_do_disco(_pasta(args))         # 09.1: o terminal mostra o dono já com a troca (última cópia, sem rede)
    projeto = getattr(args, "projeto", None)
    if projeto and projeto not in reg.loops:
        print(f"🔴 projeto {projeto!r} não está no registro ({', '.join(reg.loops)})", file=sys.stderr)
        return 2
    from . import daemon
    vivo = daemon.daemon_vivo(_pasta(args))
    estado = Estado(args.db)
    try:
        if args.cmd == "daemon":                     # --simular
            orq = daemon.Orquestrador(estado, carregar_registro=lambda: reg, pasta=_pasta(args),
                                      sondar=((lambda r, e: _do_cache(r, e)) if vivo else None))
            if vivo:
                print(f"(o daemon está no ar, pid {vivo.get('pid')}: a simulação usa o cache dele, sem nova leitura)")
            print(_simulacao(orq.ciclo(simular=True)))
            return 0
        if args.cmd in ("acao", "relancar"):
            from . import acoes
            try:
                if args.cmd == "relancar":
                    feito = acoes.relancar(reg, estado, args.projeto, args.item)
                else:
                    feito = acoes.executar(reg, estado, args.nome, args.projeto, args.item,
                                           {"fala": args.fala, "titulo": args.titulo, "url": args.url,
                                            "politica": args.politica},
                                           escopo=args.escopo)
            except acoes.AcaoRecusada as exc:
                print(f"🔴 {exc}", file=sys.stderr)
                return 2
            if feito.saida:
                print(feito.saida.rstrip())
            print(feito.mensagem)
            for ln in feito.linhas:
                print(ln)
            return 0 if feito.ok else 1
        if args.cmd == "tick" and vivo:
            print(f"🔴 o daemon está no ar (pid {vivo.get('pid')}) e já tica a cada ciclo — use `status --cache`",
                  file=sys.stderr)
            return 2
        cache = getattr(args, "cache", False) or bool(vivo)
        if cache:
            if vivo and not getattr(args, "cache", False):
                print(f"(daemon no ar, pid {vivo.get('pid')}: mostrando o último tick dele)", file=sys.stderr)
            resultados, fonte = vista.resultados_do_cache(reg, estado), "cache"
            quando = vista.ultimo_tick(estado) or agora()          # R2-02: a hora da leitura, não a da consulta
        else:
            tk = tick.rodar(reg, estado)
            resultados, fonte, quando = tk.resultados, "tick", tk.inicio
            if args.cmd in ("inbox", "status"):                 # R2-02: sonda caída mostra a última leitura boa
                resultados = vista.completar_com_cache(reg, resultados, estado)
        if args.cmd == "tick":
            for p, res in resultados.items():
                c = vista.contagem(res.itens)
                print(f"{p}: {c['total'] - c['fim']} itens · {c['dele']} esperam você · {c['maquina']} com a máquina"
                      + (f" · {c['terceiro']} com outra pessoa" if c.get("terceiro") else "")
                      + (f" · {c['esperando']} esperando a vez" if c.get("esperando") else "")
                      + f" · {c['parados']} parados" + (f" · ⏸ {res.inativo}" if res.inativo else "")
                      + (f" · 🔴 {res.erro}" if res.erro else ""))
            print("tempo por sonda: " + " · ".join(f"{k} {v:.1f} s ({tk.leituras.get(k, 0)} leit.)"
                                                   for k, v in tk.por_sonda.items()))
            print(f"tick: {tk.segundos:.1f} s")
            return 0
        if args.cmd == "status":
            if args.json:
                print(json.dumps(vista.status_json(reg, resultados, fonte=fonte, gerado_em=quando, todos=args.todos,
                                                   projeto=projeto), ensure_ascii=False, indent=1))
            else:
                print(vista.status_texto(reg, resultados, todos=args.todos, projeto=projeto))
            return 0
        if args.json:
            print(json.dumps(vista.inbox_json(reg, resultados, fonte=fonte, gerado_em=quando),
                             ensure_ascii=False, indent=1))
        else:
            print(vista.inbox_texto(reg, resultados))
        return 0
    finally:
        estado.fechar()


def _do_cache(reg, estado):
    """Um `Tick` montado do cache (para a simulação com o daemon no ar)."""
    from . import vista
    from .estado import agora
    from .tick import Tick
    tk = Tick(inicio=agora())
    tk.resultados = vista.resultados_do_cache(reg, estado)
    return tk


if __name__ == "__main__":
    sys.exit(main())
