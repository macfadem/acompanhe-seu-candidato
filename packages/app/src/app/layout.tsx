// Archivo com os eixos de peso e de largura (a largura 125% é a dos títulos).
import '@fontsource-variable/archivo/wdth.css';
import './globals.css';
import './aplicativo.css';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { fonteDeDados } from '@/fontes/escolher';
import { Abas } from '@/componentes/Abas';
import { AvisoDeExemplo } from '@/componentes/OrigemDosDados';

export const metadata: Metadata = {
  title: { default: 'Acompanhe Seu Candidato', template: '%s | Acompanhe Seu Candidato' },
  description:
    'Como votam deputados federais e senadores nas votações nominais de plenário, com link para a fonte oficial em cada registro.',
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#1b1a23' },
  ],
};

const REPOSITORIO = 'https://github.com/macfadem/acompanhe-seu-candidato';

/** As duas cúpulas do Congresso Nacional: Senado (para baixo) e Câmara (para cima). Decorativo. */
function Cupulas() {
  return (
    <svg viewBox="0 0 52 24" aria-hidden="true" focusable="false">
      <path d="M3 17.5a10 10 0 0 1 20 0z" fill="currentColor" />
      <path d="M27 9.5h22a11 11 0 0 1-22 0z" fill="currentColor" />
      <path d="M1 21h50" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

export default function Layout({ children }: { children: ReactNode }) {
  const { origem } = fonteDeDados();
  return (
    <html lang="pt-BR">
      <body>
        <a className="pular" href="#conteudo">
          Pular para o conteúdo
        </a>
        <header className="topo">
          <div className="faixa">
            <Link href="/" className="marca">
              <Cupulas />
              <span>Acompanhe Seu Candidato</span>
            </Link>
            <Abas />
          </div>
        </header>
        <AvisoDeExemplo origem={origem} />
        <main id="conteudo" className="faixa conteudo">
          {children}
        </main>
        <footer className="rodape">
          <div className="faixa">
            <p>
              Dados oficiais da <a href="https://dadosabertos.camara.leg.br">Câmara</a> e do{' '}
              <a href="https://legis.senado.leg.br/dadosabertos">Senado</a>. Projeto independente, de{' '}
              <a href={REPOSITORIO}>código aberto</a>. <Link href="/sobre">Como funciona</Link>
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}
