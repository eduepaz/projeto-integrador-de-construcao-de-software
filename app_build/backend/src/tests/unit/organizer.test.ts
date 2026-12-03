import { describe, it, expect, vi } from 'vitest';
import { FakeDb } from './helpers/fakes.js';
import { OrganizerUseCase } from '../../application/use-cases/organizer-use-case.js';
import { CatalogQueryUseCase } from '../../application/use-cases/catalog-query-use-case.js';
import { ICatalogCache } from '../../application/catalog-cache.js';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../application/errors.js';

const ORG = { id: 'org-1', role: 'ORGANIZER' };
const OTHER_ORG = { id: 'org-2', role: 'ORGANIZER' };
const ADMIN = { id: 'adm', role: 'ADMIN' };

function cache(initial: Record<string, unknown> = {}) {
  const data = new Map(Object.entries(initial));
  const c: ICatalogCache & { invalidated: string[] } = {
    invalidated: [],
    get: vi.fn(async (key: string) => (data.get(key) as any) ?? null),
    set: vi.fn(async (key: string, value: unknown) => { data.set(key, value); }),
    invalidate: vi.fn(async (keys: string[]) => { c.invalidated.push(...keys); keys.forEach((k) => data.delete(k)); }),
  };
  return c;
}

function ownedEvent(db: FakeDb, ownerId = ORG.id) {
  return db.on('select organizador_id from eventos', [{ organizador_id: ownerId }]);
}

describe('OrganizerUseCase', () => {
  it('deve criar evento como rascunho do proprio organizador', async () => {
    const db = new FakeDb().on('insert into eventos', [{ id: 'e1', status: 'RASCUNHO' }]);

    const event = await new OrganizerUseCase(db, cache()).createEvent(ORG, { titulo: ' Rock ', local: 'Arena' });

    expect(event.status).toBe('RASCUNHO');
    expect(db.executed('insert into eventos')[0].params.slice(0, 2)).toEqual(['org-1', 'Rock']);
  });

  it('deve exigir titulo e local', async () => {
    await expect(new OrganizerUseCase(new FakeDb(), cache()).createEvent(ORG, { titulo: '', local: '' })).rejects.toBeInstanceOf(ValidationError);
  });

  it('deve impedir que um organizador altere evento de outro, mas permitir ao admin', async () => {
    const db = ownedEvent(new FakeDb(), OTHER_ORG.id);
    db.on('select count(a.id) as total', [{ total: 10 }]);
    db.on('update eventos set status', [{ id: 'e1', status: 'PUBLICADO' }]);
    const useCase = new OrganizerUseCase(db, cache());

    await expect(useCase.updateEventStatus(ORG, 'e1', 'PUBLICADO')).rejects.toBeInstanceOf(ForbiddenError);
    await expect(useCase.updateEventStatus(ADMIN, 'e1', 'PUBLICADO')).resolves.toMatchObject({ status: 'PUBLICADO' });
  });

  it('nao deve publicar evento sem assentos e deve invalidar o cache ao publicar', async () => {
    const empty = ownedEvent(new FakeDb()).on('select count(a.id) as total', [{ total: 0 }]);
    await expect(new OrganizerUseCase(empty, cache()).updateEventStatus(ORG, 'e1', 'PUBLICADO')).rejects.toMatchObject({ code: 'EVENTO_SEM_ASSENTOS' });

    const ready = ownedEvent(new FakeDb()).on('select count(a.id) as total', [{ total: 5 }]).on('update eventos', [{ id: 'e1' }]);
    const c = cache();
    await new OrganizerUseCase(ready, c).updateEventStatus(ORG, 'e1', 'PUBLICADO');
    expect(c.invalidated).toEqual(['catalog:events', 'catalog:event:e1']);
  });

  it('deve validar datas da sessao e dados do lote', async () => {
    const useCase = new OrganizerUseCase(new FakeDb(), cache());
    await expect(useCase.createSession(ORG, 'e1', { data_inicio: '2026-12-10T20:00:00Z', data_fim: '2026-12-10T19:00:00Z' })).rejects.toBeInstanceOf(ValidationError);
    await expect(useCase.createLot(ORG, 's1', { nome: 'Lote', preco_base: -1, capacidade_total: 10, fim_vendas: '2026-12-01' })).rejects.toBeInstanceOf(ValidationError);
  });

  it('deve criar sessao e lote em evento proprio', async () => {
    const db = ownedEvent(new FakeDb())
      .on('insert into sessoes', [{ id: 's1' }])
      .on('select evento_id from sessoes', [{ evento_id: 'e1' }])
      .on('insert into lotes', [{ id: 'l1' }]);
    const useCase = new OrganizerUseCase(db, cache());

    await expect(useCase.createSession(ORG, 'e1', { data_inicio: '2026-12-10T19:00:00Z', data_fim: '2026-12-10T23:00:00Z' })).resolves.toMatchObject({ id: 's1' });
    await expect(useCase.createLot(ORG, 's1', { nome: 'Pista', preco_base: 120, capacidade_total: 100, fim_vendas: '2026-12-09' })).resolves.toMatchObject({ id: 'l1' });
  });

  it('deve gerar mapa de assentos respeitando a capacidade do lote', async () => {
    const db = ownedEvent(new FakeDb())
      .on('from lotes l join sessoes s', [{ id: 'l1', sessao_id: 's1', preco_base: '120.00', capacidade_total: 100, evento_id: 'e1', assentos_existentes: 20 }])
      .on('insert into assentos', { rows: [], rowCount: 48 });

    const result = await new OrganizerUseCase(db, cache()).createSeatMap(ORG, 'l1', { setor: 'Pista', linhas: ['a', 'b', 'c', 'd'], assentosPorLinha: 12 });

    expect(result.criados).toBe(48);
    expect(db.executed('insert into assentos')[0].params[4]).toEqual(['A', 'B', 'C', 'D']);
  });

  it('deve recusar mapa que excede a capacidade ou tem fileiras repetidas', async () => {
    const db = ownedEvent(new FakeDb())
      .on('from lotes l join sessoes s', [{ id: 'l1', sessao_id: 's1', preco_base: '120.00', capacidade_total: 50, evento_id: 'e1', assentos_existentes: 40 }]);
    const useCase = new OrganizerUseCase(db, cache());

    await expect(useCase.createSeatMap(ORG, 'l1', { setor: 'Pista', linhas: ['A'], assentosPorLinha: 20 })).rejects.toBeInstanceOf(ConflictError);
    await expect(useCase.createSeatMap(ORG, 'l1', { setor: 'Pista', linhas: ['A', 'a'], assentosPorLinha: 2 })).rejects.toBeInstanceOf(ValidationError);
  });

  it('deve bloquear assento disponivel e recusar assento ja vendido', async () => {
    const db = ownedEvent(new FakeDb())
      .on('select s.evento_id from assentos', [{ evento_id: 'e1' }])
      .on('update assentos set status = $1', (params) => (params[2] === 'AVAILABLE' ? [{ id: 'a1', status: 'BLOCKED' }] : []));
    const useCase = new OrganizerUseCase(db, cache());

    await expect(useCase.setSeatBlocked(ORG, 'a1', true)).resolves.toMatchObject({ status: 'BLOCKED' });
    await expect(useCase.setSeatBlocked(ORG, 'a1', false)).rejects.toMatchObject({ code: 'ASSENTO_EM_USO' });
  });

  it('deve retornar 404 para lote ou assento inexistente', async () => {
    const useCase = new OrganizerUseCase(new FakeDb(), cache());
    await expect(useCase.createSeatMap(ORG, 'x', { setor: 'P', linhas: ['A'], assentosPorLinha: 1 })).rejects.toBeInstanceOf(NotFoundError);
    await expect(useCase.setSeatBlocked(ORG, 'x', true)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('CatalogQueryUseCase (cache-aside no Redis)', () => {
  it('deve responder do cache sem consultar o banco', async () => {
    const db = new FakeDb();
    const events = await new CatalogQueryUseCase(db, cache({ 'catalog:events': [{ id: 'e1' }] })).listPublishedEvents();

    expect(events).toEqual([{ id: 'e1' }]);
    expect(db.calls).toHaveLength(0);
  });

  it('deve consultar o banco e preencher o cache quando nao ha entrada', async () => {
    const db = new FakeDb().on("where e.status = 'publicado'", [{ id: 'e1' }]);
    const c = cache();

    await new CatalogQueryUseCase(db, c).listPublishedEvents();

    expect(c.set).toHaveBeenCalledWith('catalog:events', [{ id: 'e1' }], 30);
  });

  it('deve montar o detalhe do evento com sessoes e lotes', async () => {
    const db = new FakeDb()
      .on('where e.id = $1', [{ id: 'e1', titulo: 'Final' }])
      .on('from sessoes where evento_id', [{ id: 's1' }])
      .on('from lotes l', [{ id: 'l1' }]);

    const event = await new CatalogQueryUseCase(db, cache()).getEvent('e1');

    expect(event).toMatchObject({ id: 'e1', sessoes: [{ id: 's1' }], lotes: [{ id: 'l1' }] });
    await expect(new CatalogQueryUseCase(new FakeDb(), cache()).getEvent('x')).rejects.toBeInstanceOf(NotFoundError);
  });
});
