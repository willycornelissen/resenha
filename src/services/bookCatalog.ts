import { Book } from '../types'

interface BrasilApiIsbnResponse {
  isbn?: string
  title?: string
  subtitle?: string | null
  authors?: string[]
  publisher?: string | null
  synopsis?: string | null
  year?: number | null
  page_count?: number | null
  subjects?: string[]
  cover_url?: string | null
}

/**
 * Converte ISBN-10 válido em ISBN-13 (prefixo 978).
 */
export function isbn10ToIsbn13(isbn10: string): string | null {
  if (!/^\d{9}[\dX]$/.test(isbn10)) {
    return null
  }

  const prefix12 = `978${isbn10.slice(0, 9)}`
  let sum = 0
  for (let i = 0; i < 12; i++) {
    sum += Number(prefix12[i]) * (i % 2 === 0 ? 1 : 3)
  }
  const checkDigit = (10 - (sum % 10)) % 10
  return `${prefix12}${checkDigit}`
}

/**
 * Converte ISBN-13 com prefixo 978 em ISBN-10.
 */
export function isbn13ToIsbn10(isbn13: string): string | null {
  if (!/^978\d{10}$/.test(isbn13)) {
    return null
  }

  const base9 = isbn13.slice(3, 12)
  let sum = 0
  for (let i = 0; i < 9; i++) {
    sum += Number(base9[i]) * (10 - i)
  }
  const remainder = (11 - (sum % 11)) % 11
  const checkDigit = remainder === 10 ? 'X' : String(remainder)
  return `${base9}${checkDigit}`
}

/**
 * Retorna o ISBN normalizado seguido de sua variante equivalente (ISBN-10 <-> ISBN-13), se existir.
 */
export function getIsbnVariants(cleanIsbn: string): string[] {
  if (cleanIsbn.length === 10) {
    const isbn13 = isbn10ToIsbn13(cleanIsbn)
    return isbn13 ? [cleanIsbn, isbn13] : [cleanIsbn]
  }
  if (cleanIsbn.length === 13) {
    const isbn10 = isbn13ToIsbn10(cleanIsbn)
    return isbn10 ? [cleanIsbn, isbn10] : [cleanIsbn]
  }
  return [cleanIsbn]
}

/**
 * Busca livros primariamente no Open Library (aberto, sem rate-limit abusivo e gratuito)
 * com fallback para Google Books API. Quando a busca é um código ISBN válido,
 * utiliza diretamente o fluxo especializado de busca por ISBN.
 */
export async function searchBooks(query: string): Promise<Book[]> {
  const trimmed = query.trim()
  if (!trimmed) {
    return []
  }

  const normalizedIsbn = normalizeIsbn(trimmed)
  if (normalizedIsbn) {
    const isbnBook = await searchBookByIsbn(normalizedIsbn)
    if (isbnBook) {
      return [isbnBook]
    }
  }

  // 1. Tentar Open Library (Catálogo global aberto)
  try {
    const olUrl = `https://openlibrary.org/search.json?q=${encodeURIComponent(
      trimmed
    )}&limit=10`

    const response = await fetch(olUrl)
    if (response.ok) {
      const data = await response.json()
      if (data.docs && Array.isArray(data.docs) && data.docs.length > 0) {
        const books = data.docs.map((doc: any): Book => {
          const coverUrl = doc.cover_i
            ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg`
            : undefined

          const authors =
            Array.isArray(doc.author_name) && doc.author_name.length > 0
              ? doc.author_name
              : ['Autor desconhecido']

          const publishedYear = doc.first_publish_year
            ? String(doc.first_publish_year)
            : 'N/D'

          const categories =
            Array.isArray(doc.subject) && doc.subject.length > 0
              ? doc.subject.slice(0, 3)
              : []

          let description = ''
          if (doc.first_sentence && Array.isArray(doc.first_sentence) && doc.first_sentence.length > 0) {
            description = `"${doc.first_sentence[0]}"`
          } else {
            description = `${doc.title}, obra de ${authors.join(', ')} publicada originalmente em ${publishedYear}.`
          }

          return {
            id: doc.key ? doc.key.replace('/works/', '') : 'ol_' + Math.random().toString(36).substring(2, 9),
            title: doc.title || 'Título desconhecido',
            authors,
            publishedYear,
            description,
            thumbnail: coverUrl,
            categories,
            language: Array.isArray(doc.language) ? doc.language[0] : undefined,
            isbn: Array.isArray(doc.isbn) && doc.isbn.length > 0 ? doc.isbn[0] : undefined,
          }
        })

        if (books.length > 0) {
          return books
        }
      }
    }
  } catch (olError) {
    console.warn('Open Library API offline ou inacessível, tentando fallback:', olError)
  }

  // 2. Fallback: Google Books API (caso Open Library não retorne nada)
  try {
    const gbUrl = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(
      trimmed
    )}&maxResults=10&printType=books`

    const gbResponse = await fetch(gbUrl)
    if (gbResponse.ok) {
      const data = await gbResponse.json()
      if (data.items && Array.isArray(data.items)) {
        return data.items.map((item: any): Book => {
          const info = item.volumeInfo || {}
          let thumbnail = info.imageLinks?.thumbnail || info.imageLinks?.smallThumbnail
          if (thumbnail && thumbnail.startsWith('http://')) {
            thumbnail = thumbnail.replace('http://', 'https://')
          }

          let publishedYear = ''
          if (info.publishedDate) {
            const match = info.publishedDate.match(/^(\d{4})/)
            publishedYear = match ? match[1] : info.publishedDate
          }

          const isbn = Array.isArray(info.industryIdentifiers)
            ? info.industryIdentifiers.find((id: any) => id.type === 'ISBN_13' || id.type === 'ISBN_10')?.identifier
            : undefined

          return {
            id: item.id || 'gb_' + Math.random().toString(36).substring(2, 9),
            title: info.title || 'Título desconhecido',
            authors: Array.isArray(info.authors) && info.authors.length > 0 ? info.authors : ['Autor desconhecido'],
            publishedYear: publishedYear || 'N/D',
            description: info.description || 'Sem descrição ou sinopse disponível.',
            thumbnail: thumbnail || undefined,
            categories: Array.isArray(info.categories) ? info.categories : [],
            pageCount: info.pageCount || undefined,
            publisher: info.publisher || undefined,
            isbn,
          }
        })
      }
    }
  } catch (gbError) {
    console.warn('Google Books API fallback falhou:', gbError)
  }

  return []
}

/**
 * Identifica uma obra a partir de texto livre ou busca natural utilizando a IA (Gemini).
 * Exemplo: "o livro da revolução dos animais do george orwell" -> { title: "A Revolução dos Bichos", ... }
 */
export async function identifyBookWithAI(
  query: string,
  apiKey: string
): Promise<Book | null> {
  const trimmed = query.trim()
  if (!trimmed || !apiKey) {
    return null
  }

  const prompt = `Identifique o livro referido pelo usuário: "${trimmed}".
Retorne ESTRITAMENTE um JSON válido com o seguinte formato, sem texto antes ou depois:
{
  "title": "Título oficial em português ou original",
  "authors": ["Nome do Autor"],
  "publishedYear": "Ano de publicação original",
  "description": "Sinopse factual da obra em 2 ou 3 frases",
  "categories": ["Gênero literário"]
}`

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 500,
        },
      }),
    })

    if (!response.ok) return null

    const data = await response.json()
    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || ''

    // Extrai o bloco JSON
    const jsonMatch = rawText.match(/\{[\s\S]*\}/)
    if (!jsonMatch) return null

    const parsed = JSON.parse(jsonMatch[0])
    return {
      id: 'ai_' + Math.random().toString(36).substring(2, 9),
      title: parsed.title || trimmed,
      authors: Array.isArray(parsed.authors) && parsed.authors.length > 0 ? parsed.authors : ['Autor desconhecido'],
      publishedYear: parsed.publishedYear || 'N/D',
      description: parsed.description || 'Identificado via IA.',
      categories: Array.isArray(parsed.categories) ? parsed.categories : ['Literatura'],
    }
  } catch (e) {
    console.error('Falha ao identificar livro via IA:', e)
    return null
  }
}

/**
 * Normaliza e valida um código ISBN (aceita formatos com ou sem traços e prefixo "ISBN").
 * Retorna o código limpo (apenas números ou X final) ou null caso seja inválido.
 */
export function normalizeIsbn(isbn: string): string | null {
  const withoutPrefix = isbn.trim().replace(/^isbn(?:-?(?:10|13))?[:\s]*/i, '')
  const clean = withoutPrefix.replace(/[-\s]/g, '').toUpperCase()
  // ISBN-10: 9 dígitos seguidos de 1 dígito ou 'X'
  // ISBN-13: 13 dígitos
  if (/^(?:\d{9}[\dX]|\d{13})$/.test(clean)) {
    return clean
  }
  return null
}

async function fetchFromOpenLibraryBooksApi(
  cleanIsbn: string,
  variants: string[]
): Promise<Book | null> {
  try {
    const bibkeys = variants.map((v) => `ISBN:${v}`).join(',')
    const bibUrl = `https://openlibrary.org/api/books?bibkeys=${encodeURIComponent(bibkeys)}&jscmd=data&format=json`
    const res = await fetch(bibUrl)
    if (!res.ok) return null

    const data = await res.json()
    const item = variants.map((v) => data[`ISBN:${v}`]).find((entry) => entry && entry.title)
    if (!item) return null

    const title: string = item.title
    const authors: string[] =
      Array.isArray(item.authors) && item.authors.length > 0
        ? item.authors.map((a: any) => a.name || 'Autor desconhecido')
        : ['Autor desconhecido']

    let publishedYear = 'N/D'
    if (item.publish_date) {
      const match = String(item.publish_date).match(/\d{4}/)
      publishedYear = match ? match[0] : String(item.publish_date)
    }

    const thumbnail =
      item.cover?.large ||
      item.cover?.medium ||
      item.cover?.small ||
      undefined

    const categories: string[] =
      Array.isArray(item.subjects) && item.subjects.length > 0
        ? item.subjects.slice(0, 3).map((s: any) => s.name || String(s))
        : ['Literatura']

    const publisher =
      Array.isArray(item.publishers) && item.publishers.length > 0
        ? item.publishers[0].name
        : undefined

    const pageCount = item.number_of_pages || undefined

    const notesText =
      typeof item.notes === 'string'
        ? item.notes
        : typeof item.notes?.value === 'string'
        ? item.notes.value
        : ''

    const isTechnicalNote =
      notesText &&
      (notesText.toLowerCase().startsWith('includes bibliographical') ||
        notesText.toLowerCase().includes('index.') ||
        notesText.length < 20)

    const description =
      notesText && !isTechnicalNote
        ? notesText
        : `${title}, obra de ${authors.join(', ')}${
            publisher ? `, publicada por ${publisher}` : ''
          } em ${publishedYear}. ISBN: ${cleanIsbn}.`

    return {
      id: `isbn_${cleanIsbn}`,
      title,
      authors,
      publishedYear,
      description,
      thumbnail,
      categories,
      pageCount,
      publisher,
      isbn: cleanIsbn,
    }
  } catch (err) {
    console.warn('Open Library Books API falhou para ISBN:', err)
    return null
  }
}

async function fetchFromOpenLibrarySearchApi(
  cleanIsbn: string,
  variants: string[]
): Promise<Book | null> {
  for (const variant of variants) {
    try {
      const searchUrl = `https://openlibrary.org/search.json?isbn=${encodeURIComponent(variant)}&limit=1`
      const res = await fetch(searchUrl)
      if (!res.ok) continue

      const data = await res.json()
      if (!data.docs || !Array.isArray(data.docs) || data.docs.length === 0) {
        continue
      }

      const doc = data.docs[0]
      const coverUrl = doc.cover_i
        ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg`
        : `https://covers.openlibrary.org/b/isbn/${cleanIsbn}-M.jpg`

      const authors =
        Array.isArray(doc.author_name) && doc.author_name.length > 0
          ? doc.author_name
          : ['Autor desconhecido']

      const publishedYear = doc.first_publish_year
        ? String(doc.first_publish_year)
        : 'N/D'

      const categories =
        Array.isArray(doc.subject) && doc.subject.length > 0
          ? doc.subject.slice(0, 3)
          : ['Literatura']

      const description =
        doc.first_sentence && Array.isArray(doc.first_sentence) && doc.first_sentence.length > 0
          ? `"${doc.first_sentence[0]}"`
          : `${doc.title || 'Livro'}, obra de ${authors.join(', ')} publicada em ${publishedYear}. ISBN: ${cleanIsbn}.`

      return {
        id: doc.key ? doc.key.replace('/works/', '') : `isbn_${cleanIsbn}`,
        title: doc.title || 'Título desconhecido',
        authors,
        publishedYear,
        description,
        thumbnail: coverUrl,
        categories,
        isbn: cleanIsbn,
      }
    } catch (searchErr) {
      console.warn('Open Library Search API falhou para ISBN:', searchErr)
    }
  }
  return null
}

async function fetchFromBrasilApi(cleanIsbn: string): Promise<Book | null> {
  try {
    const brasilApiUrl = `https://brasilapi.com.br/api/isbn/v1/${encodeURIComponent(cleanIsbn)}`
    const res = await fetch(brasilApiUrl)
    if (!res.ok) return null

    const data: BrasilApiIsbnResponse = await res.json()
    if (!data || !data.title) return null

    const subtitle = data.subtitle?.trim()
    const title = subtitle ? `${data.title}: ${subtitle}` : data.title

    const parsedAuthors = Array.isArray(data.authors)
      ? data.authors.map((a) => a.trim()).filter(Boolean)
      : []
    const authors = parsedAuthors.length > 0 ? parsedAuthors : ['Autor desconhecido']

    const publishedYear = data.year ? String(data.year) : 'N/D'
    const publisher = data.publisher?.trim() || undefined
    const resolvedIsbn = data.isbn?.trim() || cleanIsbn

    const synopsis = data.synopsis?.trim()
    const description = synopsis
      ? synopsis
      : `${title}, obra de ${authors.join(', ')}${
          publisher ? `, publicada por ${publisher}` : ''
        } em ${publishedYear}. ISBN: ${resolvedIsbn}.`

    let thumbnail = data.cover_url?.trim() || undefined
    if (thumbnail && thumbnail.startsWith('http://')) {
      thumbnail = thumbnail.replace('http://', 'https://')
    }

    const categories =
      Array.isArray(data.subjects) && data.subjects.length > 0
        ? data.subjects.slice(0, 3)
        : ['Literatura']

    const pageCount =
      typeof data.page_count === 'number' && data.page_count > 0
        ? data.page_count
        : undefined

    return {
      id: `brasilapi_${resolvedIsbn}`,
      title,
      authors,
      publishedYear,
      description,
      thumbnail,
      categories,
      pageCount,
      publisher,
      isbn: resolvedIsbn,
    }
  } catch (err) {
    console.warn('BrasilAPI ISBN falhou:', err)
    return null
  }
}

async function fetchFromGoogleBooksIsbn(
  cleanIsbn: string,
  variants: string[]
): Promise<Book | null> {
  for (const variant of variants) {
    try {
      const gbUrl = `https://www.googleapis.com/books/v1/volumes?q=isbn:${encodeURIComponent(variant)}&maxResults=1`
      const gbRes = await fetch(gbUrl)
      if (!gbRes.ok) continue

      const gbData = await gbRes.json()
      if (!gbData.items || !Array.isArray(gbData.items) || gbData.items.length === 0) {
        continue
      }

      const item = gbData.items[0]
      const info = item.volumeInfo || {}
      let thumbnail = info.imageLinks?.thumbnail || info.imageLinks?.smallThumbnail
      if (thumbnail && thumbnail.startsWith('http://')) {
        thumbnail = thumbnail.replace('http://', 'https://')
      }

      let publishedYear = 'N/D'
      if (info.publishedDate) {
        const match = String(info.publishedDate).match(/^(\d{4})/)
        publishedYear = match ? match[1] : String(info.publishedDate)
      }

      return {
        id: item.id || `gb_isbn_${cleanIsbn}`,
        title: info.title || 'Título desconhecido',
        authors: Array.isArray(info.authors) && info.authors.length > 0 ? info.authors : ['Autor desconhecido'],
        publishedYear,
        description: info.description || `Obra identificada pelo ISBN ${cleanIsbn}.`,
        thumbnail,
        categories: Array.isArray(info.categories) ? info.categories : ['Literatura'],
        pageCount: info.pageCount || undefined,
        publisher: info.publisher || undefined,
        isbn: cleanIsbn,
      }
    } catch (gbErr) {
      console.warn('Google Books API fallback falhou para ISBN:', gbErr)
    }
  }
  return null
}

/**
 * Busca uma obra especificamente pelo código ISBN (aceita ISBN-10 e ISBN-13).
 * Tenta sequencialmente:
 * 1. Open Library Books API (detalhada com capa e metadados)
 * 2. Open Library Search API
 * 3. BrasilAPI ISBN (CBL / Mercado Editorial — essencial para edições brasileiras como prefixos 65 e 85)
 * 4. Google Books API (fallback)
 */
export async function searchBookByIsbn(isbn: string): Promise<Book | null> {
  const clean = normalizeIsbn(isbn)
  if (!clean) {
    return null
  }

  const variants = getIsbnVariants(clean)
  const providers = [
    () => fetchFromOpenLibraryBooksApi(clean, variants),
    () => fetchFromOpenLibrarySearchApi(clean, variants),
    () => fetchFromBrasilApi(clean),
    () => fetchFromGoogleBooksIsbn(clean, variants),
  ]

  for (const queryProvider of providers) {
    const book = await queryProvider()
    if (book) {
      return book
    }
  }

  return null
}
