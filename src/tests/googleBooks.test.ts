import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  searchBooks,
  searchBookByIsbn,
  normalizeIsbn,
  isbn10ToIsbn13,
  isbn13ToIsbn10,
  getIsbnVariants,
} from '../services/googleBooks'

describe('searchBooks service (Open Library + Fallback)', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('retorna array vazio quando a query for vazia ou conter apenas espaços', async () => {
    const resultsEmpty = await searchBooks('')
    const resultsSpaces = await searchBooks('   ')
    expect(resultsEmpty).toEqual([])
    expect(resultsSpaces).toEqual([])
  })

  it('mapeia os dados do Open Library para o tipo Book corretamente', async () => {
    const mockOlResponse = {
      docs: [
        {
          key: '/works/OL1003040W',
          title: 'Dom Casmurro',
          author_name: ['Machado de Assis'],
          first_publish_year: 1899,
          cover_i: 647501,
          subject: ['Ficção', 'Literatura Brasileira'],
          first_sentence: ['Uma noite destas, vindo da cidade para o Engenho Novo...'],
        },
      ],
    }

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => mockOlResponse,
    } as Response)

    const books = await searchBooks('Dom Casmurro')
    expect(books).toHaveLength(1)
    expect(books[0].title).toBe('Dom Casmurro')
    expect(books[0].authors).toEqual(['Machado de Assis'])
    expect(books[0].publishedYear).toBe('1899')
    expect(books[0].thumbnail).toBe('https://covers.openlibrary.org/b/id/647501-M.jpg')
    expect(books[0].description).toContain('Uma noite destas')
  })

  it('trata falha de rede retornando array vazio sem quebrar a aplicação', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network offline'))
    const books = await searchBooks('Qualquer Livro')
    expect(books).toEqual([])
  })
})

describe('searchBookByIsbn service', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('valida e normaliza ISBNs de 10 e 13 dígitos com ou sem traços', () => {
    expect(normalizeIsbn('978-85-359-0277-8')).toBe('9788535902778')
    expect(normalizeIsbn('9788535902778')).toBe('9788535902778')
    expect(normalizeIsbn('85-359-0277-5')).toBe('8535902775')
    expect(normalizeIsbn('0-19-852663-X')).toBe('019852663X')
    expect(normalizeIsbn('019852663x')).toBe('019852663X')
    expect(normalizeIsbn('6555191864')).toBe('6555191864')
    expect(normalizeIsbn('ISBN: 6555191864')).toBe('6555191864')

    // Casos inválidos
    expect(normalizeIsbn('')).toBeNull()
    expect(normalizeIsbn('12345')).toBeNull()
    expect(normalizeIsbn('livro-qualquer')).toBeNull()
  })

  it('converte corretamente entre ISBN-10 e ISBN-13', () => {
    expect(isbn10ToIsbn13('6555191864')).toBe('9786555191868')
    expect(isbn13ToIsbn10('9786555191868')).toBe('6555191864')
    expect(isbn10ToIsbn13('8535902775')).toBe('9788535902778')
    expect(isbn13ToIsbn10('9788535902778')).toBe('8535902775')
    expect(isbn10ToIsbn13('019852663X')).toBe('9780198526636')
    expect(getIsbnVariants('6555191864')).toEqual(['6555191864', '9786555191868'])
    expect(getIsbnVariants('9791034301234')).toEqual(['9791034301234'])
  })

  it('retorna null se o ISBN fornecido for inválido', async () => {
    const book = await searchBookByIsbn('invalido123')
    expect(book).toBeNull()
  })

  it('encontra e mapeia obra pelo ISBN via Open Library Books API', async () => {
    const cleanIsbn = '9788535902778'
    const mockBibResponse = {
      [`ISBN:${cleanIsbn}`]: {
        title: 'A ditadura envergonhada',
        authors: [{ name: 'Elio Gaspari' }],
        publish_date: '2002',
        number_of_pages: 417,
        publishers: [{ name: 'Companhia das Letras' }],
        subjects: [{ name: 'History' }, { name: 'Military government' }],
        cover: {
          medium: 'https://covers.openlibrary.org/b/id/3609103-M.jpg',
        },
      },
    }

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => mockBibResponse,
    } as Response)

    const book = await searchBookByIsbn('978-85-359-0277-8')
    expect(book).not.toBeNull()
    expect(book?.title).toBe('A ditadura envergonhada')
    expect(book?.authors).toEqual(['Elio Gaspari'])
    expect(book?.publishedYear).toBe('2002')
    expect(book?.publisher).toBe('Companhia das Letras')
    expect(book?.pageCount).toBe(417)
    expect(book?.isbn).toBe(cleanIsbn)
  })

  it('trata falha de rede retornando null sem travar a interface', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network offline'))
    const book = await searchBookByIsbn('978-85-359-0277-8')
    expect(book).toBeNull()
  })

  it('encontra obra brasileira pelo ISBN-10 6555191864 via BrasilAPI quando Open Library não possui o registro', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({}),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ docs: [] }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ docs: [] }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          isbn: '9786555191868',
          title: 'O canto de Circe e a arte da memória',
          subtitle: null,
          authors: ['Giordano Bruno', 'Aurora Fornoni Bernardini'],
          publisher: 'Editora Iluminuras',
          synopsis: 'Tradução comentada da obra filosófica de Giordano Bruno.',
          year: 2023,
          page_count: 218,
          subjects: ['Filosofia e disciplinas relacionadas', 'Mnemônica', 'Arte'],
          cover_url: null,
          provider: 'cbl',
        }),
      } as Response)

    const book = await searchBookByIsbn('6555191864')
    expect(book).not.toBeNull()
    expect(book?.title).toBe('O canto de Circe e a arte da memória')
    expect(book?.authors).toEqual(['Giordano Bruno', 'Aurora Fornoni Bernardini'])
    expect(book?.publisher).toBe('Editora Iluminuras')
    expect(book?.publishedYear).toBe('2023')
    expect(book?.pageCount).toBe(218)
    expect(book?.isbn).toBe('9786555191868')
    expect(book?.description).toContain('Giordano Bruno')
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it('faz fallback para Google Books quando Open Library e BrasilAPI não localizam o ISBN', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) } as Response)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ docs: [] }) } as Response)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ docs: [] }) } as Response)
      .mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({}) } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          items: [
            {
              id: 'gb123',
              volumeInfo: {
                title: '1984',
                authors: ['George Orwell'],
                publishedDate: '1950-01-01',
                description: 'Distopia clássica.',
                categories: ['Fiction'],
                pageCount: 328,
                publisher: 'Signet Classic',
              },
            },
          ],
        }),
      } as Response)

    const book = await searchBookByIsbn('978-0-451-52493-5')
    expect(book).not.toBeNull()
    expect(book?.title).toBe('1984')
    expect(book?.authors).toEqual(['George Orwell'])
    expect(book?.publishedYear).toBe('1950')
    expect(book?.isbn).toBe('9780451524935')
  })

  it('resolve busca no catálogo geral quando o termo digitado for um ISBN válido', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) } as Response)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ docs: [] }) } as Response)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ docs: [] }) } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          isbn: '9786555191868',
          title: 'O canto de Circe e a arte da memória',
          authors: ['Giordano Bruno'],
          publisher: 'Editora Iluminuras',
          year: 2023,
          page_count: 218,
        }),
      } as Response)

    const books = await searchBooks('6555191864')
    expect(books).toHaveLength(1)
    expect(books[0].title).toBe('O canto de Circe e a arte da memória')
    expect(books[0].isbn).toBe('9786555191868')
  })
})
