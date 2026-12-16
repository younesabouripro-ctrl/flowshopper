import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ProductVisual } from '../src/components/ProductVisual';
import { categoryTone, emojiImage, productEmoji, productImage } from '../src/lib/visual';

describe('productEmoji', () => {
  it('choisit un pictogramme d’après le nom du produit', () => {
    expect(productEmoji('Coral Bay Gourmet Baguette 1 piece', 'Bakery')).toBe('🥖');
    expect(productEmoji('Brand Butter biscuits 200 g', 'Snacks & Sweets')).toBe('🍪');
    expect(productEmoji('Brand Butterhead lettuce 1 piece', 'Fruits & Vegetables')).toBe('🥬');
    expect(productEmoji('Brand Chocolate ice cream 500 ml', 'Frozen')).toBe('🍨');
    expect(productEmoji('Brand Lemon dishwashing liquid 500 ml', 'Cleaning')).toBe('🧽');
    expect(productEmoji('Brand Wet cat food chicken 400 g', 'Pet')).toBe('🐈');
  });

  it('se rabat sur le rayon, puis sur un panier', () => {
    expect(productEmoji('Produit mystère', 'Bakery')).toBe('🍞');
    expect(productEmoji('Produit mystère', 'Inconnu')).toBe('🛒');
  });

  it('donne un fond par rayon', () => {
    expect(categoryTone('Beverages')).toBe('tone-drinks');
    expect(categoryTone('Autre')).toBe('tone-food');
  });
});

describe('ProductVisual', () => {
  const base = { name: 'Coral Bay Gourmet Baguette 1 piece', brand: 'Coral Bay Gourmet', category: 'Food', subcategory: 'Bakery', size: 1, unit: 'piece' };

  it('affiche l’illustration du type de produit, décorative, sans photo', () => {
    render(<ProductVisual product={{ ...base, imageUrl: null }} />);
    const img = screen.getByTestId('product-visual').querySelector('img');
    expect(img).toHaveAttribute('src', '/produits/1f956.webp'); // 🥖
    expect(img).toHaveAttribute('alt', '');
  });

  it('trouve le fichier de l’illustration, même pour un emoji à variante', () => {
    expect(productImage('Brand Wet cat food chicken 400 g', 'Pet')).toBe('/produits/1f408.webp');
    expect(emojiImage('🛍️')).toBe('/produits/1f6cd.webp');
  });

  it('affiche la photo quand elle existe', () => {
    const { container } = render(<ProductVisual product={{ ...base, imageUrl: '/api/images/FS-0001.jpg' }} size="large" />);
    const img = container.querySelector('img');
    expect(img).toHaveAttribute('src', '/api/images/FS-0001.jpg');
    expect(img).toHaveAttribute('alt', '');
    expect(container.firstChild).toHaveClass('visual-large');
  });
});
