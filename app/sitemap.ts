import type { MetadataRoute } from 'next'

// Public, indexable pages only. /certification/demo is sample data and is not listed.
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: 'https://tvpr.us/',
      changeFrequency: 'monthly',
      priority: 1,
    },
  ]
}
