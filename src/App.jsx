import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft, Box, ChevronDown, Heart, LayoutDashboard, LogOut,
  Menu, Minus, Package, Plus, Search, ShoppingBag, ShoppingCart,
  Star, Trash2, User, Users, X,
} from 'lucide-react'
import { supabase } from './lib/supabase'
import { useShop } from './lib/useShop'
import './App.css'

const currency = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(value)
const protectedPages = ['wishlist', 'cart', 'checkout', 'orders', 'order-detail']

function parseRoute(pathname = window.location.pathname, search = window.location.search) {
  const params = new URLSearchParams(search)
  const productMatch = pathname.match(/^\/products\/([^/]+)$/)
  const orderMatch = pathname.match(/^\/orders\/([^/]+)$/)
  if (productMatch) return { page: 'detail', productId: decodeURIComponent(productMatch[1]), valid: true }
  if (orderMatch) return { page: 'order-detail', orderId: decodeURIComponent(orderMatch[1]), valid: true }
  const pageByPath = {
    '/': 'home',
    '/products': 'catalog',
    '/cart': 'cart',
    '/checkout': 'checkout',
    '/wishlist': 'wishlist',
    '/orders': 'orders',
    '/admin': 'admin',
  }
  const page = pageByPath[pathname]
  if (!page) return { page: 'home', valid: false }
  return {
    page,
    query: params.get('q') || '',
    category: params.get('category') || 'All',
    sort: params.get('sort') || 'Featured',
    tab: page === 'admin' && ['dashboard', 'products', 'orders', 'customers'].includes(params.get('tab'))
      ? params.get('tab')
      : page === 'admin' ? 'dashboard' : undefined,
    valid: true,
  }
}

function routeHref(route, filters) {
  const paths = {
    home: '/',
    catalog: '/products',
    cart: '/cart',
    checkout: '/checkout',
    wishlist: '/wishlist',
    orders: '/orders',
    admin: '/admin',
  }
  if (route.page === 'detail' && route.productId) return `/products/${encodeURIComponent(route.productId)}`
  if (route.page === 'order-detail' && route.orderId) return `/orders/${encodeURIComponent(route.orderId)}`
  const path = paths[route.page] || '/'
  const params = new URLSearchParams()
  if (route.page === 'catalog' && filters) {
    if (filters.query) params.set('q', filters.query)
    if (filters.category && filters.category !== 'All') params.set('category', filters.category)
    if (filters.sort && filters.sort !== 'Featured') params.set('sort', filters.sort)
  }
  if (route.page === 'admin' && route.tab && route.tab !== 'dashboard') params.set('tab', route.tab)
  return params.size ? `${path}?${params.toString()}` : path
}

function App() {
  const shop = useShop()
  const setShopError = shop.setError
  const [route, setRoute] = useState(() => parseRoute())
  const [page, setPage] = useState(route.page)
  const [selected, setSelected] = useState(null)
  const [query, setQuery] = useState(route.query || '')
  const [category, setCategory] = useState(route.category || 'All')
  const [sort, setSort] = useState(route.sort || 'Featured')
  const [checkoutDetails, setCheckoutDetails] = useState(null)
  const [authOpen, setAuthOpen] = useState(false)
  const [pendingPage, setPendingPage] = useState(null)
  const [pendingAction, setPendingAction] = useState(null)
  const [mobileMenu, setMobileMenu] = useState(false)
  const [toast, setToast] = useState('')
  const [signedOut, setSignedOut] = useState(false)
  const checkoutRequestId = useRef(null)
  const signedOutRef = useRef(false)
  const navigationState = useRef({ route, shop, signedOut })
  const hasActiveSession = Boolean(shop.user) && !signedOut
  useEffect(() => {
    navigationState.current = { route, shop, signedOut }
  }, [route, shop, signedOut])

  const notify = (message) => {
    setToast(message)
    window.setTimeout(() => setToast(''), 2200)
  }
  const runAction = async (action, successMessage) => {
    try {
      await action()
      if (successMessage) notify(successMessage)
    } catch (error) {
      console.error(error)
      shop.setError(error.message || 'The requested operation failed.')
    }
  }
  const commitNavigation = useCallback((next, context) => {
    const target = { page: next }
    if (next === 'detail') target.productId = typeof context === 'object' ? context?.id : context
    if (next === 'order-detail') target.orderId = typeof context === 'object' ? context?.id : context
    if (next === 'admin') target.tab = context || 'dashboard'
    if (next === 'catalog') Object.assign(target, { query, category, sort })
    const destination = routeHref(target, { query, category, sort })
    const current = `${window.location.pathname}${window.location.search}`
    if (destination !== current) {
      window.history.replaceState({
        ...window.history.state,
        shopEase: true,
        scrollY: window.scrollY,
      }, '', current)
      window.history.pushState({
        shopEase: true,
        from: current,
        scrollY: 0,
      }, '', destination)
    }
    setRoute({ ...target, valid: true })
    setPage(next)
    if (next === 'catalog') {
      setQuery(target.query || '')
      setCategory(target.category || 'All')
      setSort(target.sort || 'Featured')
    }
    if (next === 'detail' && typeof context === 'object') setSelected(context)
    setMobileMenu(false)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [category, query, sort])
  const navigate = (next, context) => {
    if (protectedPages.includes(next) && (signedOutRef.current || signedOut || !shop.user)) {
      setPendingPage(next)
      setAuthOpen(true)
      return
    }
    if (next === 'admin' && (signedOutRef.current || signedOut || shop.profile?.role !== 'admin')) {
      shop.setError(shop.user ? 'Administrator access is required.' : 'Sign in with an administrator account to continue.')
      if (!shop.user) {
        setPendingPage('admin')
        setAuthOpen(true)
      }
      return
    }
    commitNavigation(next, context)
  }
  const goBack = (fallback) => {
    if (window.history.state?.shopEase && window.history.state.from) {
      window.history.back()
    } else {
      navigate(fallback)
    }
  }
  useEffect(() => {
    const previousRestoration = window.history.scrollRestoration
    window.history.scrollRestoration = 'manual'
    if (!parseRoute().valid) {
      window.history.replaceState({ shopEase: true, scrollY: 0 }, '', '/')
    } else {
      window.history.replaceState({
        ...window.history.state,
        shopEase: true,
        scrollY: window.history.state?.scrollY || 0,
      }, '', window.location.href)
      if (window.history.state?.scrollY) window.scrollTo(0, window.history.state.scrollY)
    }

    const onPopState = (event) => {
      const destination = parseRoute()
      const currentShop = navigationState.current.shop
      const requiresAuth = protectedPages.includes(destination.page) && (signedOutRef.current || navigationState.current.signedOut || (!currentShop.loading && !currentShop.user))
      const requiresAdmin = destination.page === 'admin' && (signedOutRef.current || navigationState.current.signedOut || (!currentShop.loading && currentShop.profile?.role !== 'admin'))
      if (requiresAuth || requiresAdmin || !destination.valid) {
        window.history.replaceState({ shopEase: true, scrollY: 0 }, '', '/')
        setRoute({ page: 'home', valid: true })
        setPage('home')
        window.scrollTo(0, 0)
        return
      }
      setRoute(destination)
      setPage(destination.page)
      if (destination.page === 'catalog') {
        setQuery(destination.query || '')
        setCategory(destination.category || 'All')
        setSort(destination.sort || 'Featured')
      }
      if (destination.page === 'detail') {
        setSelected(currentShop.products.find((product) => product.id === destination.productId) || null)
      }
      window.requestAnimationFrame(() => window.scrollTo(0, event.state?.scrollY || 0))
    }
    window.addEventListener('popstate', onPopState)
    return () => {
      window.removeEventListener('popstate', onPopState)
      window.history.scrollRestoration = previousRestoration
    }
  }, [])

  useEffect(() => {
    if (page !== 'catalog') return
    const destination = routeHref({ page: 'catalog' }, { query, category, sort })
    const current = `${window.location.pathname}${window.location.search}`
    if (destination !== current) {
      window.history.replaceState({ ...window.history.state, shopEase: true }, '', destination)
    }
  }, [category, page, query, sort])

  useEffect(() => {
    if (shop.loading) return
    const isRestricted = protectedPages.includes(page) && (signedOut || !shop.user)
    const isUnauthorizedAdmin = page === 'admin' && (signedOut || shop.profile?.role !== 'admin')
    if (!isRestricted && !isUnauthorizedAdmin) return
    window.history.replaceState({ shopEase: true, scrollY: 0 }, '', '/')
    setRoute({ page: 'home', valid: true })
    setPage('home')
  }, [page, shop.loading, shop.profile?.role, shop.user, signedOut])

  useEffect(() => {
    if (!pendingPage || !shop.user || !shop.profile || shop.loading) return
    if (pendingPage === 'admin' && shop.profile.role !== 'admin') {
      setShopError('Administrator access is required.')
      setPendingPage(null)
      return
    }
    commitNavigation(pendingPage)
    setPendingPage(null)
  }, [commitNavigation, pendingPage, setShopError, shop.loading, shop.profile, shop.user])

  const addToCart = (product) => {
    if (signedOutRef.current || !hasActiveSession) {
      setPendingPage('cart')
      setPendingAction({ type: 'cart', id: product.id })
      setAuthOpen(true)
      return
    }
    return runAction(() => shop.addToCart(product.id), 'Added to cart')
  }
  const toggleWishlist = (product) => {
    if (signedOutRef.current || !hasActiveSession) {
      setPendingPage('wishlist')
      setPendingAction({ type: 'wishlist', id: product.id })
      setAuthOpen(true)
      return
    }
    return runAction(() => shop.toggleWishlist(product.id), 'Wishlist updated')
  }
  const updateCart = (id, quantity) => runAction(() => shop.updateCart(id, quantity))
  const placeOrder = async (details) => {
    checkoutRequestId.current ||= crypto.randomUUID()
    try {
      await shop.placeOrder(details, checkoutRequestId.current)
      checkoutRequestId.current = null
      setCheckoutDetails(null)
      navigate('orders')
      notify('Order placed successfully')
    } catch (error) {
      console.error(error)
      shop.setError(error.message || 'The order could not be placed.')
      throw error
    }
  }

  const filteredProducts = useMemo(() => {
    let result = shop.products.filter((product) =>
      (category === 'All' || product.category === category) &&
      product.name.toLowerCase().includes(query.toLowerCase())
    )
    if (sort === 'Price: Low to High') result.sort((a, b) => a.price - b.price)
    if (sort === 'Price: High to Low') result.sort((a, b) => b.price - a.price)
    if (sort === 'Top Rated') result.sort((a, b) => b.rating - a.rating)
    return result
  }, [shop.products, category, query, sort])
  const activeProduct = route.productId
    ? shop.products.find((product) => product.id === route.productId)
    : selected

  if (!shop.configured) {
    return <BackendNotice configuration />
  }

  return (
    <div className="app">
      <header className="header">
        <button className="brand" onClick={() => navigate('home')}><span className="brand-mark"><ShoppingBag size={20} /></span>ShopEase</button>
        <nav className={mobileMenu ? 'nav open' : 'nav'}>
          <button className={page === 'home' ? 'active' : ''} onClick={() => navigate('home')}>Home</button>
          <button className={page === 'catalog' ? 'active' : ''} onClick={() => navigate('catalog')}>Products</button>
          <button onClick={() => { navigate('catalog'); setCategory('All') }}>Categories</button>
          <button onClick={() => navigate('orders')}>My Orders</button>
        </nav>
        <div className="header-actions">
          <button className="icon-button" aria-label="Search" onClick={() => navigate('catalog')}><Search size={19} /></button>
          <button className="icon-button heart-count" aria-label="Wishlist" onClick={() => navigate('wishlist')}><Heart size={19} />{shop.wishlist.length > 0 && <span>{shop.wishlist.length}</span>}</button>
          <button className="icon-button cart-count" aria-label="Cart" onClick={() => navigate('cart')}><ShoppingCart size={19} />{shop.cartCount > 0 && <span>{shop.cartCount}</span>}</button>
          <button className="icon-button account" aria-label="Account" onClick={() => setAuthOpen(true)}>{hasActiveSession ? <span className="user-initial">{shop.profile?.full_name?.charAt(0)?.toUpperCase() || <User size={15} />}</span> : <User size={19} />}</button>
          <button className="icon-button menu-button" aria-label="Menu" onClick={() => setMobileMenu(!mobileMenu)}><Menu size={21} /></button>
        </div>
      </header>

      {shop.error && <div className="error-banner" role="alert"><span>{shop.error}</span><button onClick={() => shop.setError('')} aria-label="Dismiss error"><X size={17} /></button></div>}
      {shop.loading && <div className="loading-banner">Connecting to your ShopEase store…</div>}
      {!shop.loading && !shop.products.length && <div className="loading-banner">No products yet. Sign in as an administrator and add products in the admin dashboard.</div>}
      <main>
        {page === 'home' && <Home products={shop.products} navigate={navigate} setSelected={setSelected} addToCart={addToCart} wishlist={shop.wishlistIds} toggleWishlist={toggleWishlist} />}
        {page === 'catalog' && <Catalog products={filteredProducts} categories={shop.categories} query={query} setQuery={setQuery} category={category} setCategory={setCategory} sort={sort} setSort={setSort} setSelected={setSelected} navigate={navigate} wishlist={shop.wishlistIds} toggleWishlist={toggleWishlist} addToCart={addToCart} />}
        {page === 'detail' && (activeProduct ? <ProductDetail key={activeProduct.id} product={activeProduct} addToCart={addToCart} wishlist={shop.wishlistIds} toggleWishlist={toggleWishlist} shop={shop} onSignIn={() => setAuthOpen(true)} onBack={() => goBack('catalog')} /> : shop.loading ? <div className="loading-banner">Loading product…</div> : <div className="empty-state"><h2>Product unavailable</h2><button className="primary" onClick={() => navigate('catalog')}>Browse products</button></div>)}
        {page === 'cart' && <Cart cart={shop.cart} subtotal={shop.subtotal} updateCart={updateCart} navigate={navigate} busy={shop.busy} onBack={() => goBack('catalog')} />}
        {page === 'checkout' && <Checkout subtotal={shop.subtotal} placeOrder={placeOrder} busy={shop.busy} profile={shop.profile} details={checkoutDetails} setDetails={setCheckoutDetails} onBack={() => goBack('cart')} />}
        {page === 'orders' && <Orders orders={shop.orders} navigate={navigate} shop={shop} />}
        {page === 'order-detail' && <OrderDetails order={shop.orders.find((order) => order.id === route.orderId)} shop={shop} onBack={() => goBack('orders')} />}
        {page === 'wishlist' && <Wishlist products={shop.wishlist} setSelected={setSelected} navigate={navigate} toggleWishlist={toggleWishlist} addToCart={addToCart} onBack={() => goBack('catalog')} />}
        {page === 'admin' && shop.profile?.role === 'admin' && <Admin shop={shop} tab={route.tab || 'dashboard'} onTabChange={(tab) => navigate('admin', tab)} />}
      </main>

      {page !== 'admin' && (
        <footer className="footer">
          <span>ShopEase</span>
          <nav><button onClick={() => navigate('catalog')}>Shop</button><button onClick={() => navigate('orders')}>Orders</button><button onClick={() => navigate('admin')}>Admin</button></nav>
        </footer>
      )}
      {authOpen && <AuthModal
        onClose={() => {
          setAuthOpen(false)
          setPendingPage(null)
          setPendingAction(null)
        }}
        user={hasActiveSession ? shop.user : null}
        profile={hasActiveSession ? shop.profile : null}
        onAuthenticated={(authenticatedUserId) => {
          signedOutRef.current = false
          setSignedOut(false)
          setAuthOpen(false)
          if (pendingAction) {
            const action = pendingAction
            setPendingAction(null)
            if (action.type === 'cart') void runAction(() => shop.addToCart(action.id, authenticatedUserId), 'Added to cart')
            if (action.type === 'wishlist') void runAction(() => shop.toggleWishlist(action.id, authenticatedUserId), 'Wishlist updated')
          }
        }}
        onSignOut={async () => {
          const { error } = await supabase.auth.signOut()
          if (error) throw error
          signedOutRef.current = true
          setSignedOut(true)
          setAuthOpen(false)
          setPendingPage(null)
          setPendingAction(null)
          setCheckoutDetails(null)
          window.history.replaceState({ shopEase: true, scrollY: 0 }, '', '/')
          setRoute({ page: 'home', valid: true })
          setPage('home')
          window.scrollTo(0, 0)
        }}
        onUpdateProfile={shop.updateProfile}
        busy={shop.busy}
      />}
      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}

export default App

function BackendNotice({ configuration }) {
  return <div className="backend-notice"><ShoppingBag size={34} /><h1>ShopEase</h1><p>{configuration ? 'Connect a Supabase project to load the store. No local or sample data is used.' : 'The store could not connect to its backend.'}</p><small>Copy .env.example to .env.local, add your Supabase URL and publishable/anon key, then run the SQL setup.</small></div>
}

function Home({ products, navigate, setSelected, addToCart, wishlist, toggleWishlist }) {
  return (
    <div className="page">
      <section className="hero-section">
        <div className="hero-copy">
          <span className="eyebrow">NEW COLLECTION 2026</span>
          <h1>Upgrade your<br />everyday style.</h1>
          <p>Discover thoughtfully designed essentials for work, travel and everything between.</p>
          <button className="primary" onClick={() => navigate('catalog')}>Shop now <span>→</span></button>
        </div>
        <div className="hero-visual">
          <div className="hero-orb" />
          {products[0]?.image && <img src={products[0].image} alt={products[0].name} />}
          <div className="hero-badge"><small>From the collection</small><strong>Explore</strong></div>
        </div>
      </section>
      <section className="section">
        <div className="section-heading"><div><span className="eyebrow">CURATED FOR YOU</span><h2>Featured products</h2></div><button className="text-button" onClick={() => navigate('catalog')}>View all <span>→</span></button></div>
        <div className="product-grid">
          {products.slice(0, 4).map((product) => <ProductCard key={product.id} product={product} setSelected={setSelected} navigate={navigate} addToCart={addToCart} wishlist={wishlist} toggleWishlist={toggleWishlist} />)}
        </div>
      </section>
      <section className="benefits">
        <div><Package /><span><strong>Free shipping</strong><small>On orders over ₹999</small></span></div>
        <div><Box /><span><strong>Easy returns</strong><small>30-day return policy</small></span></div>
        <div><Users /><span><strong>Customer support</strong><small>Here whenever you need</small></span></div>
      </section>
    </div>
  )
}

function ProductCard({ product, setSelected, navigate, addToCart, wishlist, toggleWishlist }) {
  return (
    <article className="product-card">
      <div className="product-image">
        <button className={`wish-button ${wishlist?.includes(product.id) ? 'saved' : ''}`} onClick={() => toggleWishlist(product)} aria-label="Toggle wishlist"><Heart size={18} fill={wishlist?.includes(product.id) ? 'currentColor' : 'none'} /></button>
        {product.image ? <img src={product.image} alt={product.name} onClick={() => { setSelected(product); navigate('detail', product) }} /> : <button className="image-placeholder" onClick={() => { setSelected(product); navigate('detail', product) }} aria-label={`View ${product.name}`}><Package size={38} /></button>}
      </div>
      <div className="product-info">
        <span className="category">{product.category}</span>
        <button className="product-name" onClick={() => { setSelected(product); navigate('detail', product) }}>{product.name}</button>
        <div className="product-bottom"><strong>{currency(product.price)}</strong><button className="add-button" onClick={() => addToCart(product)} aria-label={`Add ${product.name} to cart`}><Plus size={18} /></button></div>
      </div>
    </article>
  )
}

function Catalog({ products, categories, query, setQuery, category, setCategory, sort, setSort, setSelected, navigate, wishlist, toggleWishlist, addToCart }) {
  return (
    <div className="page inner-page">
      <div className="page-heading"><span className="eyebrow">EXPLORE THE COLLECTION</span><h1>All products</h1></div>
      <div className="catalog-toolbar">
        <label className="search-box"><Search size={18} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search products..." /></label>
        <label className="select-box"><select value={category} onChange={(event) => setCategory(event.target.value)}><option value="All">All categories</option>{categories.map((item) => <option value={item.name} key={item.id}>{item.name}</option>)}</select><ChevronDown size={16} /></label>
        <label className="select-box"><select value={sort} onChange={(event) => setSort(event.target.value)}>{['Featured', 'Price: Low to High', 'Price: High to Low', 'Top Rated'].map((item) => <option key={item}>{item}</option>)}</select><ChevronDown size={16} /></label>
      </div>
      {products.length ? <div className="product-grid catalog-grid">{products.map((product) => <ProductCard key={product.id} product={product} setSelected={setSelected} navigate={navigate} wishlist={wishlist} toggleWishlist={toggleWishlist} addToCart={addToCart} />)}</div> : <div className="empty-state"><Search size={38} /><h2>No products found</h2><p>Try another search or category.</p></div>}
    </div>
  )
}

function BackButton({ onClick }) {
  return <button className="page-back" type="button" onClick={onClick}><ArrowLeft size={16} /> Back</button>
}

function ProductDetail({ product, addToCart, wishlist, toggleWishlist, shop, onSignIn, onBack }) {
  const average = Number(product.rating) || 0
  const filledStars = Math.round(average)
  return (
    <div className="page inner-page">
      <BackButton onClick={onBack} />
      <div className="detail-layout">
        <div className="detail-image"><img src={product.image} alt={product.name} /></div>
        <div className="detail-copy">
          <span className="category">{product.category}</span>
          <h1>{product.name}</h1>
          <div className="rating">{product.reviews > 0
            ? <><span aria-label={`${average.toFixed(1)} out of 5 stars`}>{'★'.repeat(filledStars)}{'☆'.repeat(5 - filledStars)}</span><strong>{average.toFixed(1)}</strong><small>({product.reviews} reviews)</small></>
            : <small>No reviews yet</small>}</div>
          <div className="detail-price">{currency(product.price)}<small>Inclusive of all taxes</small></div>
          <p>{product.description}</p>
          <div className="stock-line"><span className={product.stock <= 8 ? 'low' : ''}>{product.stock <= 8 ? 'Low stock' : 'In stock'}</span><small>{product.stock} units available</small></div>
          <div className="detail-actions"><button className="primary" onClick={() => addToCart(product)}><ShoppingCart size={18} /> Add to cart</button><button className={`wish-large ${wishlist.includes(product.id) ? 'saved' : ''}`} onClick={() => toggleWishlist(product)}><Heart size={19} fill={wishlist.includes(product.id) ? 'currentColor' : 'none'} /></button></div>
        </div>
      </div>
      <ProductReviews product={product} shop={shop} onSignIn={onSignIn} />
    </div>
  )
}

function ProductReviews({ product, shop, onSignIn }) {
  const [editing, setEditing] = useState(false)
  const [success, setSuccess] = useState('')
  const isCurrentProduct = shop.reviewProductId === product.id
    && shop.reviewUserId === (shop.user?.id || null)
  const reviews = isCurrentProduct ? shop.productReviews : []
  const ownReview = shop.user ? reviews.find((review) => review.is_mine) : null
  const hasPurchased = shop.orders.some((order) => order.status !== 'cancelled'
    && order.order_items?.some((item) => item.product_id === product.id))
  const canReview = shop.profile?.role === 'customer' && hasPurchased
  const fetchProductReviews = shop.fetchProductReviews

  useEffect(() => {
    void fetchProductReviews(product.id).catch((error) => console.error(error))
  }, [fetchProductReviews, product.id])

  const refreshReviews = () => {
    void fetchProductReviews(product.id).catch((error) => console.error(error))
  }
  const submitReview = async (rating, reviewText) => {
    await shop.saveProductReview(product.id, rating, reviewText)
    setEditing(false)
    setSuccess(ownReview ? 'Your review was updated.' : 'Your review was submitted.')
  }

  return (
    <section className="product-reviews">
      <div className="reviews-heading">
        <div><span className="eyebrow">CUSTOMER FEEDBACK</span><h2>Reviews & ratings</h2></div>
        <strong>{product.reviews || 0} {product.reviews === 1 ? 'review' : 'reviews'}</strong>
      </div>
      {shop.reviewsLoading || !isCurrentProduct
        ? <p className="reviews-notice" role="status">Loading reviews…</p>
        : shop.reviewsError
          ? <div className="reviews-error" role="alert"><span>{shop.reviewsError}</span><button className="text-button" onClick={refreshReviews}>Try again</button></div>
          : reviews.length
            ? <div className="review-list">{reviews.map((review) => <article className="review-card" key={review.id}>
              <div className="review-card-heading">
                <div><strong>{review.reviewer_name}</strong>{review.is_mine && <small className="your-review-label">Your review</small>}</div>
                <time dateTime={review.created_at}>{new Date(review.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</time>
              </div>
              <div className="review-stars" aria-label={`${review.rating} out of 5 stars`}>{'★'.repeat(review.rating)}{'☆'.repeat(5 - review.rating)}</div>
              <p>{review.review_text}</p>
            </article>)}</div>
            : <p className="reviews-notice">No reviews yet.</p>}

      {success && <p className="review-success" role="status">{success}</p>}
      {canReview && (!ownReview || editing)
        ? <ProductReviewForm
          key={`${product.id}-${ownReview?.id || 'new'}-${ownReview?.updated_at || ''}`}
          review={ownReview}
          busy={shop.reviewBusy}
          onCancel={ownReview ? () => setEditing(false) : null}
          onSubmit={submitReview}
        />
        : canReview && ownReview
          ? <button className="secondary-button review-edit-button" onClick={() => { setSuccess(''); setEditing(true) }}>Edit your review</button>
          : shop.user && shop.loading
            ? <p className="reviews-notice" role="status">Checking purchase eligibility…</p>
            : shop.user && shop.profile?.role === 'customer'
              ? <p className="reviews-notice">Reviews are available after purchasing this product.</p>
              : !shop.user
                ? <p className="reviews-notice">Sign in with a customer account and purchase this product to leave a review. <button className="text-button" onClick={onSignIn}>Sign in</button></p>
                : null}
    </section>
  )
}

function ProductReviewForm({ review, busy, onCancel, onSubmit }) {
  const [rating, setRating] = useState(review?.rating || 0)
  const [text, setText] = useState(review?.review_text || '')
  const [error, setError] = useState('')
  const submit = async (event) => {
    event.preventDefault()
    const body = text.trim()
    if (rating < 1 || rating > 5) {
      setError('Choose a star rating before submitting.')
      return
    }
    if (body.length < 5 || body.length > 2000) {
      setError('Review text must be between 5 and 2000 characters.')
      return
    }
    setError('')
    try {
      await onSubmit(rating, body)
    } catch (submitError) {
      setError(submitError.message || 'Your review could not be saved.')
    }
  }

  return (
    <form className="review-form" onSubmit={submit}>
      <h3>{review ? 'Edit your review' : 'Write a review'}</h3>
      <fieldset className="rating-input">
        <legend>Your rating</legend>
        <div>{[1, 2, 3, 4, 5].map((value) => <button
          key={value}
          type="button"
          className={value <= rating ? 'selected' : ''}
          aria-label={`Rate ${value} star${value === 1 ? '' : 's'}`}
          aria-pressed={rating === value}
          onClick={() => setRating(value)}
        ><Star size={25} fill={value <= rating ? 'currentColor' : 'none'} /></button>)}</div>
      </fieldset>
      <label className="review-text-label">Your review
        <textarea value={text} onChange={(event) => setText(event.target.value)} minLength="5" maxLength="2000" rows="4" required placeholder="Share your experience with this product…" />
      </label>
      {error && <p className="modal-error" role="alert">{error}</p>}
      <div className="review-form-actions">
        <button className="primary" type="submit" disabled={busy}>{busy ? 'Saving review…' : review ? 'Save changes' : 'Submit review'}</button>
        {onCancel && <button className="secondary-button" type="button" disabled={busy} onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  )
}

function Cart({ cart, subtotal, updateCart, navigate, busy, onBack }) {
  return (
    <div className="page inner-page">
      <BackButton onClick={onBack} />
      <div className="page-heading"><span className="eyebrow">YOUR SELECTION</span><h1>Shopping cart</h1></div>
      {cart.length ? <div className="cart-layout">
        <div className="cart-table">
          {cart.map((item) => <div className="cart-row" key={item.id}>
            <img src={item.image} alt={item.name} />
            <div className="cart-name"><strong>{item.name}</strong><small>{item.category}</small></div>
            <strong>{currency(item.price)}</strong>
            <div className="quantity"><button onClick={() => updateCart(item.id, item.quantity - 1)}><Minus size={14} /></button><span>{item.quantity}</span><button onClick={() => updateCart(item.id, item.quantity + 1)}><Plus size={14} /></button></div>
            <button className="trash" onClick={() => updateCart(item.id, 0)}><Trash2 size={17} /></button>
          </div>)}
        </div>
        <aside className="summary-card"><h3>Order summary</h3><div><span>Subtotal</span><strong>{currency(subtotal)}</strong></div><div><span>Shipping</span><strong>{subtotal >= 999 ? 'Free' : currency(99)}</strong></div><div className="summary-total"><span>Total</span><strong>{currency(subtotal + (subtotal >= 999 ? 0 : 99))}</strong></div><button className="primary full" disabled={busy} onClick={() => navigate('checkout')}>Proceed to checkout</button></aside>
      </div> : <div className="empty-state"><ShoppingCart size={42} /><h2>Your cart is empty</h2><p>Add a few essentials to get started.</p><button className="primary" onClick={() => navigate('catalog')}>Continue shopping</button></div>}
    </div>
  )
}

function Checkout({ subtotal, placeOrder, busy, profile, details, setDetails, onBack }) {
  const formDetails = details || {
    name: profile?.full_name || '',
    email: profile?.email || '',
    phone: profile?.phone || '',
    address: '',
    city: '',
    pincode: '',
  }
  const update = (event) => setDetails({ ...formDetails, [event.target.name]: event.target.value })
  const submit = async (event) => {
    event.preventDefault()
    try { await placeOrder(formDetails) } catch { /* the page-level alert displays the RPC error */ }
  }
  return (
    <div className="page inner-page">
      <BackButton onClick={onBack} />
      <div className="page-heading"><span className="eyebrow">SECURE CHECKOUT</span><h1>Delivery details</h1></div>
      <form className="checkout-layout" onSubmit={submit}>
        <div className="form-card">
          <h3>Contact information</h3>
          <div className="field-grid">
            <label>Full name<input name="name" value={formDetails.name} onChange={update} required /></label>
            <label>Email address<input type="email" name="email" value={formDetails.email} readOnly required /></label>
            <label>Phone number<input name="phone" value={formDetails.phone} onChange={update} required /></label>
            <label>Pin code<input name="pincode" value={formDetails.pincode} onChange={update} required /></label>
            <label className="span-two">Delivery address<input name="address" value={formDetails.address} onChange={update} required /></label>
            <label className="span-two">City<input name="city" value={formDetails.city} onChange={update} required /></label>
          </div>
        </div>
        <aside className="summary-card"><h3>Payment summary</h3><div><span>Items</span><strong>{currency(subtotal)}</strong></div><div><span>Delivery</span><strong>{subtotal >= 999 ? 'Free' : currency(99)}</strong></div><div className="summary-total"><span>Total</span><strong>{currency(subtotal + (subtotal >= 999 ? 0 : 99))}</strong></div><button className="primary full" type="submit" disabled={busy || subtotal <= 0}>{busy ? 'Placing order…' : 'Place order'}</button></aside>
      </form>
    </div>
  )
}

function Orders({ orders, navigate, shop }) {
  return (
    <div className="page inner-page">
      <div className="page-heading"><span className="eyebrow">PURCHASES</span><h1>My orders</h1></div>
      {orders.length ? <div className="orders-table"><div className="orders-header"><span>Order</span><span>Date</span><span>Items</span><span>Total</span><span>Status & actions</span></div>{orders.map((order) => <div className="orders-row" key={order.id}><button className="order-link" onClick={() => navigate('order-detail', order.id)}>#{order.id.slice(0, 8)}</button><span>{order.date}</span><span>{order.itemCount} items</span><strong>{currency(order.amount)}</strong><div className="customer-order-actions"><span className={`status ${order.status}`}>{order.status}</span><CancellationControls order={order} shop={shop} /></div></div>)}</div> : <div className="empty-state"><Package size={42} /><h2>No orders yet</h2><p>When you place an order, it will appear here.</p><button className="primary" onClick={() => navigate('catalog')}>Start shopping</button></div>}
    </div>
  )
}

function CancellationControls({ order, shop }) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const request = order.cancellationRequest
  const canRequest = order.status === 'processing' && request?.status !== 'pending'

  const submit = async (event) => {
    event.preventDefault()
    setError('')
    try {
      await shop.requestOrderCancellation(order.id, reason)
      setOpen(false)
      setReason('')
    } catch (requestError) {
      setError(requestError.message || 'The cancellation request could not be submitted.')
    }
  }

  return (
    <div className="cancellation-controls">
      {request && <div className="request-state">
        <span className={`status cancellation-${request.status}`}>Cancellation {request.status}</span>
        {request.status === 'rejected' && request.admin_response && <small>Admin: {request.admin_response}</small>}
      </div>}
      {canRequest && <button className="text-button request-cancellation" onClick={() => setOpen(true)}>Request cancellation</button>}
      {open && <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setOpen(false)}>
        <form className="auth-modal cancellation-modal" onSubmit={submit}>
          <button type="button" className="modal-close" onClick={() => setOpen(false)} aria-label="Close"><X size={18} /></button>
          <span className="eyebrow">ORDER #{order.id.slice(0, 8)}</span>
          <h2>Request cancellation</h2>
          <p>Tell us why you would like to cancel this processing order.</p>
          <label>Reason<textarea value={reason} onChange={(event) => setReason(event.target.value)} rows="4" maxLength="1000" required /></label>
          {error && <p className="modal-error" role="alert">{error}</p>}
          <button className="primary full" type="submit" disabled={shop.busy || !reason.trim()}>{shop.busy ? 'Submitting…' : 'Submit request'}</button>
        </form>
      </div>}
    </div>
  )
}

function OrderDetails({ order, shop, onBack }) {
  if (!order) {
    return <div className="page inner-page"><BackButton onClick={onBack} /><div className="empty-state"><h2>{shop.loading ? 'Loading order…' : 'Order unavailable'}</h2></div></div>
  }
  return (
    <div className="page inner-page">
      <BackButton onClick={onBack} />
      <div className="page-heading"><span className="eyebrow">ORDER DETAILS</span><h1>#{order.id.slice(0, 8)}</h1></div>
      <div className="order-detail-layout">
        <section className="admin-card">
          <div className="order-detail-heading"><h3>Items</h3><span className={`status ${order.status}`}>{order.status}</span></div>
          {order.order_items.map((item) => <div className="order-item-row" key={item.id}>
            <span><strong>{item.product_name}</strong><small>SKU {item.sku} · Qty {item.quantity}</small></span>
            <strong>{currency(Number(item.line_total))}</strong>
          </div>)}
          <div className="order-total"><span>Total</span><strong>{currency(order.amount)}</strong></div>
        </section>
        <aside className="admin-card order-delivery">
          <h3>Delivery</h3>
          <strong>{order.customer_name}</strong>
          <span>{order.customer_email}</span>
          <span>{order.customer_phone}</span>
          <span>{order.shipping_address}, {order.shipping_city} {order.shipping_pincode}</span>
          <span>Placed {order.date}</span>
          <CancellationControls order={order} shop={shop} />
        </aside>
      </div>
    </div>
  )
}

function Wishlist({ products, setSelected, navigate, toggleWishlist, addToCart, onBack }) {
  return (
    <div className="page inner-page"><BackButton onClick={onBack} /><div className="page-heading"><span className="eyebrow">SAVED ITEMS</span><h1>Wishlist</h1></div>{products.length ? <div className="product-grid catalog-grid">{products.map((product) => <ProductCard key={product.id} product={product} setSelected={setSelected} navigate={navigate} addToCart={addToCart} wishlist={products.map((item) => item.id)} toggleWishlist={toggleWishlist} />)}</div> : <div className="empty-state"><Heart size={42} /><h2>Your wishlist is empty</h2><button className="primary" onClick={() => navigate('catalog')}>Discover products</button></div>}</div>
  )
}

function AuthModal({ onClose, user, profile, onAuthenticated, onSignOut, onUpdateProfile, busy }) {
  const [mode, setMode] = useState(user ? 'profile' : 'login')
  const [form, setForm] = useState({ name: profile?.full_name || '', email: profile?.email || '', phone: profile?.phone || '', password: '' })
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const submit = async (event) => {
    event.preventDefault()
    setError('')
    setMessage('')
    try {
      if (mode === 'profile') {
        await onUpdateProfile({ name: form.name, phone: form.phone })
        setMessage('Profile updated.')
        return
      }
      const result = mode === 'login'
        ? await supabase.auth.signInWithPassword({ email: form.email, password: form.password })
        : await supabase.auth.signUp({
          email: form.email,
          password: form.password,
          options: { data: { full_name: form.name.trim() } },
        })
      if (result.error) throw result.error
      if (mode === 'register' && !result.data.session) {
        setMessage('Registration received. Check your email and confirm the address before signing in.')
        return
      }
      onAuthenticated(result.data.session?.user.id)
    } catch (authError) {
      console.error(authError)
      setError(authError.message || 'Authentication failed.')
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="auth-modal">
        <button className="modal-close" onClick={onClose}><X size={18} /></button>
        {user ? <>
          <div className="profile-avatar">{(profile?.full_name || profile?.email || 'U').charAt(0).toUpperCase()}</div>
          <span className="eyebrow">YOUR ACCOUNT</span><h2>Account profile</h2>
          <form onSubmit={submit}>
            <label>Full name<input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required /></label>
            <label>Email address<input type="email" value={profile?.email || ''} readOnly /></label>
            <label>Phone<input value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} /></label>
            <button className="primary full" type="submit" disabled={busy}>Save profile</button>
            <button className="back-button" type="button" disabled={busy} onClick={async () => {
              try { await onSignOut() } catch (authError) { setError(authError.message || 'Sign out failed.') }
            }}><LogOut size={16} /> Sign out</button>
          </form>
        </> : <>
          <span className="eyebrow">{mode === 'login' ? 'WELCOME BACK' : 'CREATE ACCOUNT'}</span><h2>{mode === 'login' ? 'Sign in to ShopEase' : 'Join ShopEase'}</h2>
          <form onSubmit={submit}>
            {mode === 'register' && <label>Full name<input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required /></label>}
            <label>Email address<input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} required /></label>
            <label>Password<input type="password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} minLength="6" required /></label>
            <button className="primary full" type="submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
          </form>
          <button className="auth-switch" onClick={() => { setError(''); setMessage(''); setMode(mode === 'login' ? 'register' : 'login') }}>{mode === 'login' ? 'New here? Create an account' : 'Already have an account? Sign in'}</button>
        </>}
        {message && <p className="modal-message" role="status">{message}</p>}
        {error && <p className="modal-error" role="alert">{error}</p>}
      </div>
    </div>
  )
}

function RejectionModal({ request, busy, onClose, onSubmit }) {
  const [explanation, setExplanation] = useState('')
  const [error, setError] = useState('')
  const submit = async (event) => {
    event.preventDefault()
    if (!explanation.trim()) {
      setError('Enter an explanation for the customer.')
      return
    }
    setError('')
    await onSubmit(explanation.trim())
  }
  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <form className="auth-modal cancellation-modal" onSubmit={submit}>
        <button type="button" className="modal-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        <span className="eyebrow">ORDER #{request.order_id.slice(0, 8)}</span>
        <h2>Reject cancellation</h2>
        <label>Explanation for the customer<textarea value={explanation} onChange={(event) => setExplanation(event.target.value)} rows="4" maxLength="500" required /></label>
        {error && <p className="modal-error" role="alert">{error}</p>}
        <button className="primary full" type="submit" disabled={busy || !explanation.trim()}>{busy ? 'Saving…' : 'Reject request'}</button>
      </form>
    </div>
  )
}

function Admin({ shop, tab, onTabChange }) {
  const [editing, setEditing] = useState(null)
  const [stockEdits, setStockEdits] = useState({})
  const [rejecting, setRejecting] = useState(null)
  const orders = shop.adminOrders
  const products = shop.products
  const cancellationRequests = shop.cancellationRequests
  const salesOrders = orders.filter((order) => order.status !== 'cancelled')
  const totalSales = salesOrders.reduce((sum, order) => sum + order.amount, 0)
  const salesByDay = Array.from({ length: 7 }, (_, index) => {
    const date = new Date()
    date.setDate(date.getDate() - (6 - index))
    const key = date.toLocaleDateString('en-CA')
    return {
      label: date.toLocaleDateString('en', { weekday: 'short' }),
      total: salesOrders.filter((order) => new Date(order.created_at).toLocaleDateString('en-CA') === key)
        .reduce((sum, order) => sum + order.amount, 0),
    }
  })
  const maxDailySales = Math.max(...salesByDay.map((day) => day.total), 0)
  const run = async (operation, success) => {
    try {
      await operation()
      if (success) setEditing(null)
    } catch (error) {
      console.error(error)
      shop.setError(error.message || 'The administrator operation failed.')
    }
  }
  const reviewRequest = async (request, approve, explanation = '') => {
    try {
      await shop.reviewCancellationRequest(request.id, approve, explanation)
      setRejecting(null)
    } catch (error) {
      console.error(error)
      shop.setError(error.message || 'The cancellation request could not be reviewed.')
    }
  }
  const saveProduct = async (event) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const file = form.get('image')
    const imageFile = file instanceof File && file.size ? file : null
    await run(() => shop.saveProduct({
      id: editing.id,
      name: form.get('name'),
      sku: form.get('sku'),
      categoryId: form.get('category_id'),
      description: form.get('description'),
      price: form.get('price'),
      stock: form.get('stock'),
      active: form.get('active') === 'on',
      imageFile,
      oldImagePath: editing.image_path,
    }), true)
  }

  return (
    <div className="admin-layout">
      <aside className="admin-sidebar">
        <button className="brand" onClick={() => onTabChange('dashboard')}><span className="brand-mark"><ShoppingBag size={20} /></span>ShopEase</button>
        <nav>
          <button className={tab === 'dashboard' ? 'active' : ''} onClick={() => onTabChange('dashboard')}><LayoutDashboard size={18} /> Dashboard</button>
          <button className={tab === 'products' ? 'active' : ''} onClick={() => onTabChange('products')}><Box size={18} /> Products</button>
          <button className={tab === 'orders' ? 'active' : ''} onClick={() => onTabChange('orders')}><ShoppingCart size={18} /> Orders</button>
          <button className={tab === 'customers' ? 'active' : ''} onClick={() => onTabChange('customers')}><Users size={18} /> Customers</button>
        </nav>
      </aside>
      <main className="admin-main">
        <div className="admin-top"><div><span className="eyebrow">ADMIN WORKSPACE</span><h1>{tab === 'dashboard' ? 'Dashboard' : tab.charAt(0).toUpperCase() + tab.slice(1)}</h1></div><div className="admin-avatar">{(shop.profile?.full_name || 'A').charAt(0).toUpperCase()}</div></div>
        {tab === 'dashboard' && <>
          <div className="metric-grid">
            <Metric label="Total sales" value={currency(totalSales)} accent="terracotta" />
            <Metric label="Total orders" value={orders.length} accent="sage" />
            <Metric label="Customers" value={shop.customers.length} accent="navy" />
            <Metric label="Low stock items" value={products.filter((item) => item.stock <= 8).length} accent="muted" />
          </div>
          <div className="analytics-grid">
            <div className="chart-card"><h3>Sales overview · last 7 days</h3>{maxDailySales > 0 ? <><div className="bar-chart">{salesByDay.map((day) => <div key={day.label} title={`${day.label}: ${currency(day.total)}`}><span style={{ height: `${Math.max(4, day.total / maxDailySales * 100)}%` }} /></div>)}</div><div className="chart-labels">{salesByDay.map((day) => <span key={day.label}>{day.label}</span>)}</div></> : <div className="chart-empty">No sales recorded in the last seven days.</div>}</div>
            <div className="chart-card"><h3>Inventory stock</h3>{products.slice(0, 6).map((product) => <div className="stock-item" key={product.id}><span>{product.name}</span><strong>{product.stock}</strong></div>)}</div>
          </div>
        </>}
        {tab === 'products' && <div className="admin-card"><div className="table-title"><h3>Inventory</h3><button className="primary" onClick={() => setEditing({ active: true })}><Plus size={16} /> Add product</button></div><div className="inventory-table"><div className="inventory-head"><span>SKU</span><span>Product</span><span>Stock</span><span>Price</span><span>Actions</span></div>{products.map((product) => <div className="inventory-row" key={product.id}><span>{product.sku}</span><strong>{product.name}</strong><div className="stock-editor"><input aria-label={`${product.name} stock`} type="number" min="0" value={stockEdits[product.id] ?? product.stock} onChange={(event) => setStockEdits({ ...stockEdits, [product.id]: event.target.value })} /><button disabled={shop.busy || stockEdits[product.id] === undefined || Number(stockEdits[product.id]) === product.stock} onClick={() => run(async () => { await shop.updateStock(product.id, stockEdits[product.id]); setStockEdits((current) => { const next = { ...current }; delete next[product.id]; return next }) })}>Save</button></div><span>{currency(product.price)}</span><div><button onClick={() => setEditing(product)}>Edit</button><button className="danger" disabled={shop.busy} onClick={() => run(() => shop.deleteProduct(product))}>Delete</button></div></div>)}</div></div>}
        {tab === 'orders' && <>
          <div className="admin-card"><h3>Customer orders</h3>{orders.length ? <div className="orders-table admin-orders"><div className="orders-header"><span>Order</span><span>Customer</span><span>Total</span><span>Tracking status</span></div>{orders.map((order) => <div className="orders-row" key={order.id}><strong>#{order.id.slice(0, 8)}</strong><span>{order.customer?.full_name || order.customer?.email || 'Customer'}</span><strong>{currency(order.amount)}</strong><select className="status-select" value={order.status} disabled={shop.busy} onChange={(event) => run(() => shop.updateOrderStatus(order.id, event.target.value))}><option value="processing">Processing</option><option value="shipped">Shipped</option><option value="delivered">Delivered</option><option value="cancelled">Cancelled</option></select></div>)}</div> : <div className="empty-state compact"><Package size={32} /><p>No orders yet</p></div>}</div>
          <div className="admin-card cancellation-admin-card">
            <div className="table-title"><h3>Cancellation requests</h3><span>{cancellationRequests.filter((request) => request.status === 'pending').length} pending</span></div>
            {cancellationRequests.length ? <div className="cancellation-request-list">{cancellationRequests.map((request) => <div className="cancellation-request-row" key={request.id}>
              <div><strong>Order #{request.order_id.slice(0, 8)}</strong><span>{request.order?.customer?.full_name || 'Customer'} · {request.order?.customer?.email || '—'}</span></div>
              <div><strong>{request.order ? currency(request.order.amount) : '—'}</strong><span>Requested {new Date(request.created_at).toLocaleString()}</span></div>
              <p>{request.reason}</p>
              <div><span className={`status cancellation-${request.status}`}>{request.status}</span>{request.admin_response && <small className="admin-response">{request.admin_response}</small>}</div>
              {request.status === 'pending' && <div className="request-review-actions">
                <button className="primary" disabled={shop.busy} onClick={() => reviewRequest(request, true)}>Approve</button>
                <button className="secondary-button" disabled={shop.busy} onClick={() => setRejecting(request)}>Reject</button>
              </div>}
            </div>)}</div> : <div className="empty-state compact"><Package size={32} /><p>No cancellation requests</p></div>}
          </div>
        </>}
        {tab === 'customers' && <div className="admin-card"><h3>Customers</h3>{shop.customers.length ? shop.customers.map((customer) => {
          const initials = (customer.full_name || customer.email || '?').split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase()
          const count = orders.filter((order) => order.user_id === customer.id).length
          return <div className="customer-row" key={customer.id}><div className="customer-avatar">{initials}</div><div><strong>{customer.full_name || 'Customer'}</strong><small>{customer.email}</small></div><span>{count} {count === 1 ? 'order' : 'orders'}</span></div>
        }) : <div className="empty-state compact"><Users size={32} /><p>No customer accounts yet</p></div>}</div>}
      </main>
      {rejecting && <RejectionModal request={rejecting} busy={shop.busy} onClose={() => setRejecting(null)} onSubmit={(explanation) => reviewRequest(rejecting, false, explanation)} />}
      {editing && <div className="modal-backdrop"><form className="auth-modal product-form" onSubmit={saveProduct}><button type="button" className="modal-close" onClick={() => setEditing(null)}><X size={18} /></button><h2>{editing.id ? 'Edit product' : 'Add product'}</h2><label>Name<input name="name" defaultValue={editing.name || ''} required maxLength="160" /></label><label>SKU<input name="sku" defaultValue={editing.sku || ''} required maxLength="64" /></label><label>Category<select name="category_id" defaultValue={editing.category_id || shop.categories[0]?.id || ''} required>{shop.categories.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label><label>Description<textarea name="description" defaultValue={editing.description || ''} rows="3" /></label><div className="field-grid"><label>Price (INR)<input name="price" type="number" min="0" step="0.01" defaultValue={editing.price ?? ''} required /></label><label>Stock<input name="stock" type="number" min="0" step="1" defaultValue={editing.stock ?? 0} required /></label></div><label>Product image<input name="image" type="file" accept="image/png,image/jpeg,image/webp" /></label>{editing.image && <img className="admin-image-preview" src={editing.image} alt="Current product" />}<label className="checkbox-field"><input name="active" type="checkbox" defaultChecked={editing.active ?? true} />Visible in storefront</label><button className="primary full" type="submit" disabled={shop.busy || !shop.categories.length}>{shop.busy ? 'Saving…' : 'Save product'}</button></form></div>}
    </div>
  )
}

function Metric({ label, value, accent }) {
  return <div className={`metric-card ${accent}`}><span>{label}</span><strong>{value}</strong><i /></div>
}
